// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** What a new sandbox starts with: no rules of its own, the filled-in tokens, two practice projects, judged by gov's own commands. */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runSandboxCommand, type SandboxDeps } from "../../src/sandbox/command.js";
import { fillTokens } from "../../src/sandbox/create.js";
import { sandboxEnv } from "../../src/sandbox/env.js";
import { layoutOf } from "../../src/sandbox/layout.js";
import { leftoverTokens } from "../../src/setup/create.js";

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

describe("seeded sandbox: pure parts", () => {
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

describe("a started sandbox, judged by gov itself", function () {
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

  it("starts with NO organization rule: the learner writes the first one (the seeded rules.yaml is empty by design)", () => {
    const l = start();
    expect(gov(l, ["rules", "report"]).stdout).to.match(/0 organization/);
  });
  it("the rendered agent files are committed: `gov rules check` is clean and the working tree has nothing to commit", () => {
    const l = start();
    expect(gov(l, ["rules", "check"]).stdout).to.match(/every generated file matches the rule stores/);
    const env = sandboxEnv(l, process.env, process.platform);
    expect(exec("git", ["status", "--porcelain"], { cwd: l.govRepo, env }).stdout.trim()).to.equal("");
  });
  it("gov list shows the first practice project, and the second one is there to be started", () => {
    const l = start();
    const out = gov(l, ["list"]).stdout;
    expect(out).to.contain("PRJ-1 · Make the policy ours").and.contain("Update the user guide");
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
