// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The fake gh: argument parsing and the designed failures (plan T02.2). */
import { expect } from "chai";
import { parseArgs, typedValue, first } from "../../../src/sandbox/fake-gh/args.js";
import { GhExit, noPullRequest, repositoryEmpty, labelNotFound, notFound, unsupported } from "../../../src/sandbox/fake-gh/errors.js";

describe("fake gh: parseArgs", () => {
  it("splits words, value flags and booleans (calls seen in the recorded tour)", () => {
    const p = parseArgs(["issue", "list", "--repo", "o/r", "--label", "anchor", "--state", "all", "--json", "url,number,body", "--limit", "100"]);
    expect(p.positional).to.deep.equal(["issue", "list"]);
    expect(p.repo).to.equal("o/r");
    expect(first(p, "label")).to.equal("anchor");
    expect(first(p, "state")).to.equal("all");
    expect(first(p, "limit")).to.equal("100");
    expect(p.json).to.deep.equal(["url", "number", "body"]);
  });
  it("reads --jq and -q, and --flag=value", () => {
    expect(parseArgs(["api", "user", "--jq", ".login"]).jq).to.equal(".login");
    expect(parseArgs(["pr", "view", "-q", ".state"]).jq).to.equal(".state");
    expect(parseArgs(["pr", "view", "--json=state"]).json).to.deep.equal(["state"]);
  });
  it("keeps a repeated flag in order", () => {
    expect(parseArgs(["issue", "create", "--label", "a", "--label", "b"]).values.label).to.deep.equal(["a", "b"]);
  });
  it("collects graphql fields, typed -F against raw -f", () => {
    const p = parseArgs(["api", "graphql", "-f", "query=query { x }", "-F", "number=3", "-f", "owner=o"]);
    expect(p.fields.map((f) => f.name)).to.deep.equal(["query", "number", "owner"]);
    expect(typedValue(p.fields[0]!)).to.equal("query { x }");
    expect(typedValue(p.fields[1]!)).to.equal(3);
    expect(typedValue(p.fields[2]!)).to.equal("o");
  });
  it("a field value may hold '=' and newlines", () => {
    const q = "query=query($o:String!){\n  a(x:\"1\")\n}";
    expect(parseArgs(["api", "graphql", "-f", q]).fields[0]!.value).to.equal(q.slice(6));
  });
  it("-F and -H mean different things in api and elsewhere", () => {
    expect(parseArgs(["api", "x", "-H", "Accept: x"]).values.header).to.deep.equal(["Accept: x"]);
    expect(parseArgs(["pr", "create", "-H", "feature"]).values.head).to.deep.equal(["feature"]);
    expect(parseArgs(["issue", "create", "-F", "body.md"]).values.bodyfile).to.deep.equal(["body.md"]);
  });
  it("booleans: --paginate, -i, --private", () => {
    const p = parseArgs(["api", "-i", "--paginate", "user"]);
    expect(p.bools.has("include")).to.equal(true);
    expect(p.bools.has("paginate")).to.equal(true);
    expect(p.positional).to.deep.equal(["api", "user"]);
    expect(parseArgs(["repo", "create", "o/r", "--private", "--template", "t/t"]).bools.has("private")).to.equal(true);
  });
  it("a lone dash is a word (stdin), not a flag", () => {
    expect(parseArgs(["api", "x", "--input", "-"]).values.input).to.deep.equal(["-"]);
    expect(parseArgs(["issue", "view", "-"]).positional).to.deep.equal(["issue", "view", "-"]);
  });
  it("fails loudly on a flag it does not know, and on a missing value", () => {
    expect(() => parseArgs(["issue", "view", "--surprise"])).to.throw(GhExit, /--surprise is not supported|the flag --surprise/);
    expect(() => parseArgs(["issue", "view", "--repo"])).to.throw(GhExit, /no value/);
    expect(() => parseArgs(["api", "graphql", "-f", "novalue"])).to.throw(GhExit, /name=value/);
  });
});

describe("fake gh: designed failures (wording copied from the recorded tour)", () => {
  it("no pull request on a branch", () => {
    const e = noPullRequest("BRNCH-3-x.ISSUE-2");
    expect(e).to.be.instanceOf(GhExit);
    expect(e.code).to.equal(1);
    expect(e.stderr).to.equal('no pull requests found for branch "BRNCH-3-x.ISSUE-2"\n');
    expect(e.stdout).to.equal("");
  });
  it("empty repository: body on stdout, line on stderr", () => {
    const e = repositoryEmpty();
    expect(e.stderr).to.equal("gh: This repository is empty. (HTTP 404)\n");
    expect(JSON.parse(e.stdout)).to.include({ message: "This repository is empty.", status: "404" });
  });
  it("label not found", () => {
    expect(labelNotFound("anchor").stderr).to.equal("could not add label: 'anchor' not found\n");
  });
  it("not found and unsupported", () => {
    expect(notFound().stderr).to.equal("gh: Not Found (HTTP 404)\n");
    expect(unsupported("pr merge").stderr).to.match(/^gh \(sandbox\): pr merge is not supported/);
  });
});
