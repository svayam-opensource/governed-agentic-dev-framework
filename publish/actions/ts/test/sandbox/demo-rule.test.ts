// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The practice rule and the filled-in tokens of the seeded governance repo, judged by gov's own commands. */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runSandboxCommand, type SandboxDeps } from "../../src/sandbox/command.js";
import { DEMO_RULE_ID, demoRuleRows, withDemoClause } from "../../src/sandbox/demo-rule.js";
import { fillTokens } from "../../src/sandbox/create.js";
import { sandboxEnv } from "../../src/sandbox/env.js";
import { layoutOf } from "../../src/sandbox/layout.js";
import { leftoverTokens } from "../../src/setup/create.js";
import { policySections } from "../../src/rules/checks/sections.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONTENT = path.resolve(ROOT, "..", "..", "content");
const GH_ENTRY = path.join(ROOT, "lib", "esm", "sandbox", "fake-gh", "main.js");
const GOV_BIN = path.join(ROOT, "lib", "esm", "cli", "bin.js");

const exec: SandboxDeps["exec"] = (cmd, args, o) => {
  // mocha's NODE_OPTIONS (`--import tsx`) would follow every child gov into a temp folder where tsx is not found
  const env = { ...o.env }; delete env.NODE_OPTIONS;
  const r = spawnSync(cmd, args, { encoding: "utf8", ...(o.cwd ? { cwd: o.cwd } : {}), env });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

describe("the practice rule: pure parts", () => {
  const policy = "# P\n\n## 1. About\n\ntext\n";
  it("adds a numbered section 9 and a row whose sha is that section's sha", () => {
    const text = withDemoClause(policy);
    const sec = policySections(text).find((s) => s.section === "9")!;
    expect(sec.text).to.contain("BRNCH-");
    const rows = demoRuleRows(text, "1.0.0", "2026-01-01");
    expect(rows).to.contain(`id: ${DEMO_RULE_ID}`).and.contain(`sha: "${sec.sha}"`)
      .and.contain("resource: gov.verb, event: close").and.contain("gov-builtin/naming");
  });
  it("the second practice rule asks for a review note at close, and its sha is the sha of section 10", () => {
    const text = withDemoClause(policy);
    const sec = policySections(text).find((s) => s.section === "10")!;
    const rows = demoRuleRows(text, "1.0.0", "2026-01-01");
    expect(rows).to.contain("id: GOV-ACME-002").and.contain(`sha: "${sec.sha}"`)
      .and.contain("gov-builtin/file-required").and.contain("knowledge/review-note.md");
  });
  it("a changed clause no longer matches the row (so the sha really is bound to the text)", () => {
    const rows = demoRuleRows(withDemoClause(policy), "1.0.0", "2026-01-01");
    const changed = withDemoClause(policy).replace("BRNCH-", "XXXX-");
    expect(policySections(changed).find((s) => s.section === "9")!.sha).not.to.equal(/sha: "(\w+)"/.exec(rows)![1]);
  });
  it("fillTokens fills the tokens of text files, leaves per-project tokens, and does not touch other files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tok-"));
    try {
      fs.writeFileSync(path.join(dir, "a.md"), "# <ORG_NAME> <PROJECT_ID> <UNKNOWN_ONE>\n");
      fs.writeFileSync(path.join(dir, "b.bin"), "<ORG_NAME>");
      fillTokens(dir, { ORG_NAME: "Acme", PROJECT_ID: "must-not-be-used" });
      expect(fs.readFileSync(path.join(dir, "a.md"), "utf8")).to.equal("# Acme <PROJECT_ID> <UNKNOWN_ONE>\n");
      expect(fs.readFileSync(path.join(dir, "b.bin"), "utf8")).to.equal("<ORG_NAME>");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the practice rule, in a started sandbox, judged by gov itself", function () {
  this.timeout(180000);
  before(function () { if (!fs.existsSync(GOV_BIN)) this.skip(); /* needs the tsc output */ });
  let home = "";
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "sbx-rule-")); });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  function start(): ReturnType<typeof layoutOf> {
    const out: string[] = [];
    const code = runSandboxCommand(["sandbox", "start", "--no-shell"], {
      realHome: home, env: { ...process.env }, platform: process.platform, cwd: home,
      out: (l) => out.push(l), err: (l) => out.push(l), exec,
      content: () => ({ ok: true, contentDir: CONTENT, cleanup: () => undefined }),
      nodePath: process.execPath, ghEntry: GH_ENTRY, govBin: GOV_BIN, version: "test", now: () => "2026-01-01T00:00:00Z", enterShell: () => 0,
    });
    expect(code, out.join("\n")).to.equal(0);
    return layoutOf(home);
  }
  const gov = (l: ReturnType<typeof layoutOf>, args: string[]) => {
    const env = sandboxEnv(l, process.env, process.platform);
    delete env.NODE_OPTIONS;
    return spawnSync(process.execPath, [GOV_BIN, ...args], { cwd: l.govRepo, env, encoding: "utf8" });
  };

  it("gov counts one organization rule in force, and shows it bound to the close gate", () => {
    const l = start();
    expect(gov(l, ["rules", "report"]).stdout).to.match(/2 organization/);
    const show = gov(l, ["rules", "show", DEMO_RULE_ID]);
    expect(show.stdout).to.match(/in force/).and.match(/gov-builtin\/naming on gov\.verb close/);
  });
  it("the rendered agent files are committed: `gov rules check` is clean and the working tree has nothing to commit", () => {
    const l = start();
    expect(gov(l, ["rules", "check"]).stdout).to.match(/every generated file matches the rule stores/);
    const env = sandboxEnv(l, process.env, process.platform);
    expect(exec("git", ["status", "--porcelain"], { cwd: l.govRepo, env }).stdout.trim()).to.equal("");
  });
  it("no `<TOKEN>` is left in the seeded policy files (except per-project ones)", () => {
    const l = start();
    const left = leftoverTokens(fs.readFileSync(path.join(l.govRepo, "policies", "org-policy.md"), "utf8"))
      .filter((t) => t !== "<PROJECT_ID>" && t !== "<PRJ>");
    expect(left).to.deep.equal([]);
    expect(fs.readFileSync(path.join(l.govRepo, "policies", "org-policy.md"), "utf8")).to.contain("Acme");
  });
  it("starting the sandbox never writes the rules-pending marker (only sync and upgrade do), so the tour is not stopped", () => {
    const l = start();
    const found: string[] = [];
    const walk = (d: string): void => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name === "rules-pending") found.push(p); } };
    walk(l.root);
    expect(found).to.deep.equal([]);
  });
});
