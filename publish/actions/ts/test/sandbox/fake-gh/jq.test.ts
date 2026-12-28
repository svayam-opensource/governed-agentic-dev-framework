// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The fake gh's mini jq (plan T02.3): a row per expression gov uses, plus a scan of src/ so a new one cannot slip in. */
import { expect } from "chai";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { jq, checkJq, JqUnsupported } from "../../../src/sandbox/fake-gh/jq.js";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src");

describe("fake gh: mini jq, the expressions gov uses", () => {
  const user = { login: "sandbox-you", name: "", id: 1, email: null, type: "User" };
  const rows: [string, string, unknown, string[]][] = [
    ["field", ".login", user, ["sandbox-you"]],
    ["field // empty (present)", ".login // empty", user, ["sandbox-you"]],
    ["field // empty (empty string is a value)", ".name // empty", user, [""]],
    ["field // empty (null falls through)", ".email // empty", user, []],
    ["number prints as JSON", ".id", user, ["1"]],
    ["nested path", ".data.organization.projectV2.viewerCanUpdate", { data: { organization: { projectV2: { viewerCanUpdate: true } } } }, ["true"]],
    ["permissions", ".permissions.push", { permissions: { push: true, admin: false } }, ["true"]],
    ["length of an array", "length", [1, 2, 3], ["3"]],
    ["length of null", "length", null, ["0"]],
    ["iterate and pick", ".[].login", [{ login: "a" }, { login: "b" }], ["a", "b"]],
    ["iterate and pick body", ".[].body", [{ body: "x" }], ["x"]],
    ["iterate to json lines", ".[] | @json", [{ b: 1, a: 2 }, "s"], ['{"a":2,"b":1}', '"s"']],
    ["plan name", ".plan.name", { plan: { name: "free" } }, ["free"]],
    ["parent full_name // empty (absent)", ".parent.full_name // empty", { name: "r" }, []],
    ["state", ".state", { state: "OPEN" }, ["OPEN"]],
    ["visibility", ".visibility", { visibility: "private" }, ["private"]],
  ];
  for (const [name, expr, input, want] of rows) {
    it(name, () => { expect(jq(expr, input)).to.deep.equal(want); });
  }

  const ORG_PROBE = "{repos: [.data.organization.repositories.nodes[] | select(.object != null) | .nameWithOwner], more: .data.organization.repositories.pageInfo.hasNextPage}";
  it("the org-probe constructor, with select and sorted keys (as recorded)", () => {
    const reply = { data: { organization: { repositories: { pageInfo: { hasNextPage: false }, nodes: [
      { nameWithOwner: "o/gov", object: { __typename: "Blob" } },
      { nameWithOwner: "o/other", object: null },
    ] } } } };
    expect(jq(ORG_PROBE, reply)).to.deep.equal(['{"more":false,"repos":["o/gov"]}']);
  });
  it("an empty repos list still prints the object", () => {
    const reply = { data: { organization: { repositories: { pageInfo: { hasNextPage: false }, nodes: [] } } } };
    expect(jq(ORG_PROBE, reply)).to.deep.equal(['{"more":false,"repos":[]}']);
  });
});

describe("fake gh: mini jq refuses what it does not know", () => {
  it("an unknown function names the expression", () => {
    expect(() => jq(".a | map(.b)", { a: [] })).to.throw(JqUnsupported, /function map/);
  });
  it("indexing a string with a field is an error, not null", () => {
    expect(() => jq(".a.b", { a: "x" })).to.throw(JqUnsupported, /cannot index/);
  });
  it("unterminated string, stray character", () => {
    expect(() => checkJq('."abc')).to.throw(JqUnsupported);
    expect(() => checkJq(".a $ b")).to.throw(JqUnsupported);
  });
});

describe("fake gh: every jq expression written as a string literal in src/ is understood", () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "sandbox") walk(p, out); } else if (e.name.endsWith(".ts")) out.push(p);
    }
    return out;
  }
  it("parses them all", () => {
    const found = new Set<string>();
    const re = /"(?:--jq|-q)",\s*"((?:[^"\\]|\\.)*)"/g;
    for (const f of walk(SRC)) {
      const text = fs.readFileSync(f, "utf8");
      // `-q` is also git's "quiet": only text that looks like jq (a path, an object, an array, length) counts.
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const expr = m[1]!.replace(/\\"/g, '"');
        if (/^[.{[]|^length$/.test(expr)) found.add(expr);
      }
    }
    expect(found.size, "the scan found no jq expressions: the pattern is stale").to.be.greaterThan(10);
    const bad: string[] = [];
    for (const expr of found) { try { checkJq(expr); } catch { bad.push(expr); /* collected and reported below */ } }
    expect(bad, `jq expressions the sandbox gh cannot evaluate yet:\n  ${bad.join("\n  ")}`).to.deep.equal([]);
  });
});
