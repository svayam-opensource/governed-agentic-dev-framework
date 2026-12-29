// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** `gov sandbox status | approve`, and the Check Owner in the seeded governance.yaml. Real git, real files, a temp home. */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runSandboxCommand, type SandboxDeps } from "../../src/sandbox/command.js";
import { renderGovernance } from "../../src/sandbox/create.js";
import { sandboxEnv } from "../../src/sandbox/env.js";
import { layoutOf } from "../../src/sandbox/layout.js";
import { Store } from "../../src/sandbox/fake-gh/store.js";
import { World } from "../../src/sandbox/fake-gh/world.js";
import { runGh } from "../../src/sandbox/fake-gh/router.js";
import { createGithubVcs } from "../../src/adapters/github/vcs.js";
import { approvalOf } from "../../src/intent/approval.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONTENT = path.resolve(ROOT, "..", "..", "content");
const GH_ENTRY = path.join(ROOT, "lib", "esm", "sandbox", "fake-gh", "main.js");

const exec: SandboxDeps["exec"] = (cmd, args, o) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};
const NOW = (): string => "2026-01-01T00:00:00Z";

describe("gov sandbox status | approve", function () {
  this.timeout(120000);
  before(function () { if (!fs.existsSync(GH_ENTRY)) this.skip(); /* needs the tsc output */ });

  let home = ""; let out: string[] = []; let err: string[] = [];
  const deps = (over: Partial<SandboxDeps> = {}): SandboxDeps => ({
    realHome: home, env: { ...process.env }, platform: process.platform, cwd: home,
    out: (l) => out.push(l), err: (l) => err.push(l), exec,
    content: () => ({ ok: true, contentDir: CONTENT, cleanup: () => undefined }),
    nodePath: process.execPath, ghEntry: GH_ENTRY, version: "test", now: NOW, enterShell: () => 0, ...over,
  });
  const cmd = (args: string[], over: Partial<SandboxDeps> = {}): number => runSandboxCommand(["sandbox", ...args], deps(over));
  const said = (): string => out.join("\n");
  const refused = (): string => err.join("\n");
  const clear = (): void => { out = []; err = []; };

  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "sbx-appr-")); clear(); });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  /** A started sandbox with a branch pushed to the local remote, and a pull request for it in the fake's state. */
  function withPull(branch = "BRNCH-1-demo", number = 3): ReturnType<typeof layoutOf> {
    cmd(["start", "--no-shell"]);
    const l = layoutOf(home);
    const env = sandboxEnv(l, process.env, process.platform);
    for (const a of [["checkout", "-q", "-b", branch], ["commit", "-q", "--allow-empty", "-m", "work"], ["push", "-q", "origin", branch]]) {
      expect(exec("git", a, { cwd: l.govRepo, env }).status, a.join(" ")).to.equal(0);
    }
    new World({ store: new Store(l.state), now: NOW }).updateRepo("acme", "gov_repo", (repo) => {
      repo.prs.push({ number, title: "t", body: "", state: "OPEN", head: branch, base: "main", headSha: "", draft: false, labels: [], assignees: [], reviews: [], comments: [], author: "sandbox-you", createdAt: NOW(), mergedAt: null, nodeId: "PR_x" });
      repo.next = number + 1;
      return null;
    });
    clear();
    return l;
  }

  it("the seeded governance.yaml has a Check Owner who is not the Policy Owner", () => {
    cmd(["start", "--no-shell"]);
    const g = fs.readFileSync(path.join(layoutOf(home).govRepo, "policies", "governance.yaml"), "utf8");
    expect(g).to.match(/policy_owner:\r?\n\s+email: "sandbox-you@sandbox\.invalid"\r?\n\s+github: "sandbox-you"/);
    expect(g).to.match(/check_owner:\r?\n\s+github: "acme-checker"/);
    expect(renderGovernance('policy_owner:\n  email: ""\n  github: ""\ncheck_owner:\n  github: ""\n')).to.contain('github: "acme-checker"');
  });
  it("with no sandbox, both say so and exit 1", () => {
    expect(cmd(["approve"])).to.equal(1);
    expect(cmd(["status"])).to.equal(1);
    expect(refused()).to.match(/no sandbox here/);
  });
  it("approve with no pull request explains what opens one", () => {
    cmd(["start", "--no-shell"]);
    expect(cmd(["approve"])).to.equal(1);
    expect(refused()).to.match(/no pull request to approve yet.*gov close/);
  });
  it("the Check Owner approves the head commit, the pull request is merged, and gov's own adapter reads it as approved", async () => {
    const l = withPull();
    expect(cmd(["status"])).to.equal(0);
    expect(said()).to.match(/pull request #3 .*open, waiting for approval/).and.match(/next: gov sandbox approve/);
    clear();
    expect(cmd(["approve"]), refused()).to.equal(0);
    expect(said()).to.match(/acme-checker .* approved pull request #3/).and.match(/gov close/);
    const env = sandboxEnv(l, process.env, process.platform);
    const head = exec("git", ["rev-parse", "refs/heads/BRNCH-1-demo"], { cwd: l.bareGovRepo, env }).stdout.trim();
    expect(exec("git", ["merge-base", "--is-ancestor", head, "refs/heads/main"], { cwd: l.bareGovRepo, env }).status, "the branch is in main").to.equal(0);
    const vcs = createGithubVcs({ gh: (args) => { const x = runGh([...args], { stateDir: l.state, cwd: l.root, stdin: () => "", now: NOW }); return { status: x.code, stdout: x.stdout, stderr: x.stderr }; } });
    const a = await approvalOf(vcs, { repo: { owner: "acme", name: "gov_repo" }, number: 3 });
    expect(a.ok && a.value).to.deep.include({ approved: true, by: "acme-checker" });
    clear();
    cmd(["status"]);
    expect(said()).to.match(/approved and merged/).and.match(/gov close .*again/);
  });
  it("a second approve is refused, by number or not", () => {
    withPull();
    cmd(["approve"]);
    clear();
    expect(cmd(["approve"])).to.equal(1);
    expect(refused()).to.match(/already merged|already approved/);
    clear();
    expect(cmd(["approve", "3"])).to.equal(1);
    expect(refused()).to.match(/already approved and merged/);
  });
  it("a number with no pull request behind it is refused", () => {
    withPull();
    expect(cmd(["approve", "99"])).to.equal(1);
    expect(refused()).to.match(/no pull request #99/);
  });
  it("two open pull requests: it asks which, and does nothing", () => {
    const l = withPull();
    const w = new World({ store: new Store(l.state), now: NOW });
    w.updateRepo("acme", "gov_repo", (repo) => { repo.prs.push({ ...repo.prs[0]!, number: 4 }); return null; });
    expect(cmd(["approve"])).to.equal(1);
    expect(refused()).to.match(/2 pull requests are open \(#3, #4\)/);
    expect(w.repo("acme", "gov_repo")!.prs.every((p) => p.state === "OPEN")).to.equal(true);
  });
  it("INSIDE the sandbox (HOME is the sandbox's) the commands still find their folder", () => {
    const l = withPull();
    const inside = { ...sandboxEnv(l, process.env, process.platform) };
    const here = { env: inside, realHome: l.home };
    expect(cmd(["status"], here), refused()).to.equal(0);
    expect(said()).to.match(/pull request #3/);
    expect(cmd(["approve"], here), refused()).to.equal(0);
    // deleting the folder from inside its own shell is refused, and nothing is touched ...
    expect(cmd(["exit"], here)).to.equal(1);
    expect(refused()).to.match(/inside the sandbox/);
    expect(fs.existsSync(l.root)).to.equal(true);
    // ... and from a normal terminal it works
    expect(cmd(["exit"])).to.equal(0);
    expect(fs.existsSync(l.root)).to.equal(false);
  });
});
