// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** `gov sandbox start | reset | exit`: real git and real files in a temp "home"; nothing of the user's is touched. */
import { expect } from "chai";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runSandboxCommand, type SandboxDeps } from "../../src/sandbox/command.js";
import { removeSandbox, renderOrgConfig, cscPath } from "../../src/sandbox/create.js";
import { sandboxEnv } from "../../src/sandbox/env.js";
import { layoutOf } from "../../src/sandbox/layout.js";
import { checkGit, parseGitVersion } from "../../src/sandbox/preflight.js";
import { createNodeRegistryStore } from "../../src/resolve/registry-store.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONTENT = path.resolve(ROOT, "..", "..", "content");
const GH_ENTRY = path.join(ROOT, "lib", "esm", "sandbox", "fake-gh", "main.js");

const realExec: SandboxDeps["exec"] = (cmd, args, o) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

/** A listing of a folder tree: path, size, time. Equal before and after = untouched. */
function listing(dir: string): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(`${p}|${fs.statSync(p).size}|${fs.statSync(p).mtimeMs}`);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return crypto.createHash("sha256").update(out.sort().join("\n")).digest("hex");
}

interface Rig { home: string; out: string[]; err: string[]; shells: NodeJS.ProcessEnv[]; deps: (over?: Partial<SandboxDeps>) => SandboxDeps; clean: () => void }
function rig(): Rig {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sbx-home-"));
  const out: string[] = []; const err: string[] = []; const shells: NodeJS.ProcessEnv[] = [];
  return {
    home, out, err, shells,
    deps: (over = {}) => ({
      realHome: home, env: { ...process.env }, platform: process.platform, cwd: home,
      out: (l) => out.push(l), err: (l) => err.push(l), exec: realExec,
      content: () => ({ ok: true, contentDir: CONTENT, cleanup: () => undefined }),
      nodePath: process.execPath, ghEntry: GH_ENTRY, version: "test", now: () => "2026-01-01T00:00:00Z",
      enterShell: (env) => { shells.push(env); return 0; },
      ...over,
    }),
    clean: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

describe("sandbox: preflight (git)", () => {
  it("reads versions", () => {
    expect(parseGitVersion("git version 2.51.2.windows.1")).to.deep.equal([2, 51, 2]);
    expect(parseGitVersion("git version 2.32")).to.deep.equal([2, 32, 0]);
    expect(parseGitVersion("nonsense")).to.equal(null);
  });
  it("accepts 2.32 and newer, refuses older and missing, with a hint per OS and never a sudo line", () => {
    expect(checkGit("git version 2.32.0", "linux")).to.equal(null);
    expect(checkGit("git version 3.0.0", "linux")).to.equal(null);
    expect(checkGit("git version 2.31.9", "linux")![0]).to.match(/too old.*2\.32/);
    expect(checkGit(null, "win32")!.join(" ")).to.match(/winget|git-scm/);
    expect(checkGit(null, "darwin")!.join(" ")).to.match(/xcode-select|brew/);
    for (const p of ["linux", "darwin", "win32"] as const) expect(checkGit(null, p)!.join(" ")).not.to.match(/sudo/);
  });
});

describe("sandbox: environment", () => {
  const l = layoutOf(path.join(os.tmpdir(), "h"));
  it("points HOME, git config and PATH at the sandbox, strips credentials, leaves the base alone", () => {
    const base = { Path: "/usr/bin", GH_TOKEN: "x", GITHUB_TOKEN: "y", GOV_SETUP_CODE: "z", KEEP: "1" } as NodeJS.ProcessEnv;
    const e = sandboxEnv(l, base, "win32");
    expect(e.Path!.startsWith(l.bin + path.delimiter)).to.equal(true);
    expect(Object.keys(e).filter((k) => k.toLowerCase() === "path")).to.have.length(1);
    expect(e).to.include({ HOME: l.home, USERPROFILE: l.home, GIT_CONFIG_GLOBAL: l.gitconfig, GOV_SANDBOX: "1", GOV_SANDBOX_STATE: l.state, KEEP: "1" });
    for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "GOV_SETUP_CODE"]) expect(e[k]).to.equal(undefined);
    expect(base.GH_TOKEN).to.equal("x");
  });
  it("sets USERPROFILE only on Windows", () => {
    expect(sandboxEnv(l, { PATH: "/a" }, "linux").USERPROFILE).to.equal(undefined);
  });
});

describe("sandbox: removal is guarded", () => {
  it("refuses a folder gov did not make, and one not named .gov-sandbox", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "sbx-g-"));
    try {
      const l = layoutOf(home);
      fs.mkdirSync(l.root); fs.writeFileSync(path.join(l.root, "precious.txt"), "mine");
      const r = removeSandbox(l);
      expect(r.ok).to.equal(false);
      expect(fs.existsSync(path.join(l.root, "precious.txt"))).to.equal(true);
      const other = { ...l, root: path.join(home, "documents") };
      fs.mkdirSync(other.root);
      expect(removeSandbox(other).ok).to.equal(false);
      expect(fs.existsSync(other.root)).to.equal(true);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  it("answers 'nothing there' for a missing folder", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "sbx-g-"));
    try { expect(removeSandbox(layoutOf(home))).to.deep.equal({ ok: true, existed: false }); } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});

describe("sandbox: org config and compiler", () => {
  it("fills Acme into the example and keeps the rest", () => {
    const out = renderOrgConfig('org_name: ""\norg_short_name: ""\norg_slug: ""\norg_repo_url: ""\ngithub_org: ""\norg_gov_repo: ""\ndefault_branch: "main"\n');
    expect(out).to.contain('org_name: "Acme"').and.contain('org_slug: "ACME"').and.contain('github_org: "acme"')
      .and.contain('org_repo_url: "https://github.com/acme/gov_repo.git"').and.contain('default_branch: "main"');
  });
  it("finds csc.exe under the Windows folder", () => {
    expect(cscPath({ WINDIR: "C:\\W" })).to.match(/Framework64.*csc\.exe$/);
  });
});

describe("gov sandbox start | reset | exit", function () {
  this.timeout(120000);
  before(function () { if (!fs.existsSync(GH_ENTRY)) this.skip(); /* needs the tsc output */ });
  let r: Rig;
  beforeEach(() => { r = rig(); });
  afterEach(() => r.clean());

  it("start --no-shell makes a complete sandbox and says SANDBOX on every line", () => {
    expect(runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps())).to.equal(0);
    const l = layoutOf(r.home);
    for (const p of [l.marker, l.gitconfig, path.join(l.bin, "gh"), path.join(l.govRepo, "org-config.yaml"), path.join(l.state, "users.json"), l.bareGovRepo]) {
      expect(fs.existsSync(p), p).to.equal(true);
    }
    for (const line of [...r.out, ...r.err]) expect(line).to.match(/^SANDBOX · /);
    expect(r.shells).to.have.length(0);
  });
  it("registers Acme in the SANDBOX's registry, and the real one is not read or written", () => {
    fs.mkdirSync(path.join(r.home, ".gov"));
    fs.writeFileSync(path.join(r.home, ".gov", "workspaces"), "real\t/real/gov_repo\n");
    fs.writeFileSync(path.join(r.home, ".gov", "active"), "real\n");
    const before = listing(path.join(r.home, ".gov"));
    runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps());
    runSandboxCommand(["sandbox", "reset", "--no-shell"], r.deps());
    runSandboxCommand(["sandbox", "exit"], r.deps());
    expect(listing(path.join(r.home, ".gov")), "the real ~/.gov").to.equal(before);
  });
  it("the sandbox registry has Acme active, with a governance repo that is a real clone of the local remote", () => {
    runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps());
    const l = layoutOf(r.home);
    const store = createNodeRegistryStore({ configDir: l.govDir, home: l.home });
    expect(store.readActiveOrg()).to.equal("acme");
    expect(store.readHomes().map((h) => h.org)).to.deep.equal(["acme"]);
    const origin = realExec("git", ["-C", l.govRepo, "remote", "get-url", "origin"], { env: sandboxEnv(l, process.env, process.platform) });
    expect(origin.stdout.trim().replace(/\\/g, "/")).to.equal(l.bareGovRepo.replace(/\\/g, "/"));
  });
  it("start again goes back into the same sandbox; it is not rebuilt", () => {
    runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps());
    const l = layoutOf(r.home);
    fs.writeFileSync(path.join(l.root, "mine.txt"), "x");
    r.out.length = 0;
    runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps());
    expect(r.out.join("\n")).to.match(/already here/);
    expect(fs.existsSync(path.join(l.root, "mine.txt"))).to.equal(true);
  });
  it("start opens a shell with the sandbox environment, and the user's own environment is unchanged", () => {
    const before = { ...process.env };
    expect(runSandboxCommand(["sandbox", "start"], r.deps())).to.equal(0);
    expect(r.shells).to.have.length(1);
    const l = layoutOf(r.home);
    expect(r.shells[0]).to.include({ GOV_SANDBOX: "1", HOME: l.home });
    expect(process.env).to.deep.equal(before);
    expect(r.out.join("\n")).to.match(/you are back in your normal terminal/);
  });
  it("inside the sandbox, start says so and does nothing", () => {
    const code = runSandboxCommand(["sandbox", "start"], r.deps({ env: { ...process.env, GOV_SANDBOX: "1" } }));
    expect(code).to.equal(0);
    expect(r.out.join("\n")).to.match(/already inside/);
    expect(fs.existsSync(layoutOf(r.home).root)).to.equal(false);
  });
  it("reset deletes what is in the sandbox and builds it again", () => {
    runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps());
    const l = layoutOf(r.home);
    fs.writeFileSync(path.join(l.root, "leftover.txt"), "x");
    expect(runSandboxCommand(["sandbox", "reset", "--no-shell"], r.deps())).to.equal(0);
    expect(fs.existsSync(path.join(l.root, "leftover.txt"))).to.equal(false);
    expect(fs.existsSync(l.marker)).to.equal(true);
  });
  it("exit removes everything it made, and a second exit says there is nothing", () => {
    runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps());
    expect(runSandboxCommand(["sandbox", "exit"], r.deps())).to.equal(0);
    expect(fs.readdirSync(r.home)).to.deep.equal([]);
    r.out.length = 0;
    expect(runSandboxCommand(["sandbox", "exit"], r.deps())).to.equal(0);
    expect(r.out.join("\n")).to.match(/no sandbox to delete/);
  });
  it("a folder named .gov-sandbox that gov did not make is left alone", () => {
    const l = layoutOf(r.home);
    fs.mkdirSync(l.root); fs.writeFileSync(path.join(l.root, "theirs.txt"), "x");
    expect(runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps())).to.equal(1);
    expect(runSandboxCommand(["sandbox", "exit"], r.deps())).to.equal(1);
    expect(fs.existsSync(path.join(l.root, "theirs.txt"))).to.equal(true);
  });
  it("no git: says how to install it, creates nothing", () => {
    const noGit: SandboxDeps["exec"] = (c, a, o) => (c === "git" ? { status: 1, stdout: "", stderr: "not found" } : realExec(c, a, o));
    expect(runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps({ exec: noGit }))).to.equal(1);
    expect(r.err.join("\n")).to.match(/git is not installed/);
    expect(fs.existsSync(layoutOf(r.home).root)).to.equal(false);
  });
  it("a failure half way removes what was made", () => {
    const breaks: SandboxDeps["exec"] = (c, a, o) => (c === "git" && a[0] === "commit" ? { status: 1, stdout: "", stderr: "boom" } : realExec(c, a, o));
    expect(runSandboxCommand(["sandbox", "start", "--no-shell"], r.deps({ exec: breaks }))).to.equal(1);
    expect(r.err.join("\n")).to.match(/could not create the sandbox: .*boom/).and.match(/nothing was left behind/);
    expect(fs.existsSync(layoutOf(r.home).root)).to.equal(false);
  });
  it("content that cannot be read: says why, creates nothing", () => {
    const bad = r.deps({ content: () => ({ ok: false, lines: ["no content here"] }) });
    expect(runSandboxCommand(["sandbox", "start", "--no-shell"], bad)).to.equal(1);
    expect(r.err.join("\n")).to.match(/no content here/);
    expect(fs.existsSync(layoutOf(r.home).root)).to.equal(false);
  });
  it("an unknown subcommand is a usage error (exit 2)", () => {
    expect(runSandboxCommand(["sandbox", "bogus"], r.deps())).to.equal(2);
    expect(runSandboxCommand(["sandbox"], r.deps())).to.equal(2);
  });
});
