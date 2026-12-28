// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * T03: THROW-AWAY prototype tour. Runs gov's real code against the fake gh, offline, in a temp folder:
 *   node scripts/sandbox-tour/tour.mjs [--keep] [--only <n>]
 * Needs `tsc` output in lib/esm. Touches nothing outside the temp folder; it compares a listing of your real
 * ~/.gov before and after to prove it. Exit 0 = the tour ran to the end (GO); 1 = it stopped (NO-GO, see output).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const TS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LIB = path.join(TS, "lib", "esm");
const CONTENT = path.resolve(TS, "..", "..", "content");
const KEEP = process.argv.includes("--keep");
const imp = (p) => import(pathToFileURL(path.join(LIB, p)).href);

const fwd = (p) => p.replace(/\\/g, "/");
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", ...o });
const git = (cwd, ...a) => { const r = run("git", a, { cwd, env }); if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r.stdout; };

/** A listing of the real ~/.gov (paths, sizes, times): equal before and after means the tour did not touch it. */
function listing(dir) {
  const out = [];
  const walk = (d) => {
    let es = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; /* absent: an empty listing */ }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { const s = fs.statSync(p); out.push(`${p}|${s.size}|${s.mtimeMs}`); }
    }
  };
  walk(dir);
  return crypto.createHash("sha256").update(out.sort().join("\n")).digest("hex") + ` (${out.length} files)`;
}

const realGov = path.join(os.homedir(), ".gov");
const before = listing(realGov);
const T = fs.mkdtempSync(path.join(os.tmpdir(), "gov-sandbox-tour-"));
const home = path.join(T, "home"), state = path.join(T, "state"), remotes = path.join(T, "remotes"), bin = path.join(T, "bin");
for (const d of [home, state, remotes, bin]) fs.mkdirSync(d, { recursive: true });
console.log(`tour folder: ${T}`);

// ---- git: every https://github.com/ URL is a local folder; identity is made up; no credentials
const gitconfig = path.join(T, "gitconfig");
fs.writeFileSync(gitconfig, [
  "[user]", "\tname = Sandbox You", "\temail = you@sandbox.invalid",
  "[init]", "\tdefaultBranch = main",
  "[protocol \"file\"]", "\tallow = always",
  `[url "${fwd(remotes)}/"]`, "\tinsteadOf = https://github.com/",
  "",
].join("\n"));
const env = {
  ...process.env,
  HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
  GOV_SANDBOX_STATE: state, GH_TOKEN: "", GITHUB_TOKEN: "",
  PATH: bin + path.delimiter + process.env.PATH,
};
delete env.GH_HOST;

// ---- the fake gh launcher
const { writeLaunchers } = await imp("sandbox/fake-gh/launcher.js");
const { Store } = await imp("sandbox/fake-gh/store.js");
const { World } = await imp("sandbox/fake-gh/world.js");
const csc = (src, out) => {
  const exe = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  if (!fs.existsSync(exe)) return `csc.exe not found at ${exe}`;
  const r = run(exe, ["/nologo", "/target:exe", `/out:${out}`, src]);
  return r.status === 0 ? null : (r.stdout + r.stderr).trim();
};
const warn = writeLaunchers({ nodePath: process.execPath, entryPath: path.join(LIB, "sandbox", "fake-gh", "main.js"), dir: bin, platform: process.platform, compile: csc });
if (warn.length) { console.error(warn.join("\n")); process.exit(1); }

// ---- the governance repository: the framework's own content, configured for "Acme"
const govWork = path.join(T, "seed-gov");
fs.cpSync(CONTENT, govWork, { recursive: true });
let cfg = fs.readFileSync(path.join(govWork, "org-config.example.yaml"), "utf8");
const set = (k, v) => { cfg = cfg.replace(new RegExp(`^${k}:.*$`, "m"), `${k}: "${v}"`); };
set("org_name", "Acme"); set("org_short_name", "Acme"); set("org_slug", "ACME");
set("org_repo_url", "https://github.com/acme/gov_repo.git"); set("github_org", "acme"); set("org_gov_repo", "gov_repo");
fs.writeFileSync(path.join(govWork, "org-config.yaml"), cfg);
const bare = path.join(remotes, "acme", "gov_repo.git");
fs.mkdirSync(path.dirname(bare), { recursive: true });
git(T, "init", "-q", "--bare", bare);
git(govWork, "init", "-q", "-b", "main"); git(govWork, "add", "-A"); git(govWork, "commit", "-q", "-m", "Initial commit");
git(govWork, "push", "-q", fwd(bare), "main");
fs.rmSync(govWork, { recursive: true, force: true });
const orgDir = path.join(home, ".gov", "acme");
fs.mkdirSync(orgDir, { recursive: true });
git(T, "clone", "-q", fwd(bare), path.join(orgDir, "gov_repo"));
fs.writeFileSync(path.join(home, ".gov", "active"), "acme\n");
fs.writeFileSync(path.join(orgDir, "login"), "sandbox-you\n");

// ---- the fake's world: user, org, the governance repo
const w = new World({ store: new Store(state), now: () => new Date().toISOString() });
w.store.write("users.json", { login: "sandbox-you", id: 1001, name: null, email: null });
w.store.write("owners/acme.json", { next: 1 });
w.putRepo({
  owner: "acme", name: "gov_repo", private: true, empty: false, defaultBranch: "main", govRepo: true,
  rootEntries: fs.readdirSync(path.join(orgDir, "gov_repo")).filter((n) => n !== ".git"), next: 1, issues: [], prs: [], labels: [],
});

// ---- the steps
const gov = (args, cwd = home) => run(process.execPath, [path.join(LIB, "cli", "bin.js"), ...args], { cwd, env, input: "", timeout: 180000 });
let issueUrl = "";
const work = () => path.join(orgDir, "projects", "PRJ-1-make-the-policy-ours", "gov_repo");
const steps = [
  ["gov --version", () => gov(["--version"])],
  ["gov org add", () => gov(["org", "add", "acme", "--home", path.join(orgDir, "gov_repo")])],
  ["gov project (seed)", () => gov(["project", "Make the policy ours", "--seed"])],
  ["gov work (join, no launch)", () => gov(["work", "--project=PRJ-1", "--no-launch"])],
  ["gov issue", () => { const r = gov(["issue", "--title", "Put our name on the policy"], work()); issueUrl = (r.stdout.match(/https:\/\/\S+\/issues\/\d+/) ?? [])[0]; return r; }],
  ["gov task", () => gov(["task", issueUrl], work())],
  ["edit the title page", () => {
    const f = path.join(work(), "policies", "policy-document.yaml");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace('title: "Development and Operations Policy"', 'title: "Acme Development and Operations Policy"'));
    return { status: 0, stdout: "title page edited\n", stderr: "" };
  }],
  ["gov rules propose", () => gov(["rules", "propose"], work())],
  ["commit + push", () => {
    git(work(), "add", "-A"); git(work(), "commit", "-q", "-m", "Put our name on the policy");
    const b = git(work(), "branch", "--show-current").trim();
    git(work(), "push", "-q", "-u", "origin", b);
    return { status: 0, stdout: `pushed ${b}\n`, stderr: "" };
  }],
  ["gov merge", () => gov(["merge", issueUrl], work())],
  ["gov close", () => gov(["close", issueUrl], work())],
  // The approval phase: what `gov sandbox approve` will do. The Check Owner approves, a person merges the pull request.
  ["Check Owner approves, a person merges PR #3", () => {
    const r = w.repo("acme", "gov_repo");
    const pr = r.prs.find((x) => x.number === 3);
    if (!pr) return { status: 1, stdout: "", stderr: "no PR #3 in the fake's state\n" };
    const sha = git(bare, "rev-parse", pr.head).trim();
    const tmp = path.join(T, "merge-work");
    git(T, "clone", "-q", fwd(bare), tmp);
    const has = git(tmp, "branch", "-r").includes(`origin/${pr.base}`);
    if (has) git(tmp, "checkout", "-q", "-B", pr.base, `origin/${pr.base}`); else git(tmp, "checkout", "-q", "-B", pr.base, "origin/main");
    git(tmp, "merge", "-q", "--no-ff", "-m", `Merge pull request #3 from ${pr.head}`, `origin/${pr.head}`);
    git(tmp, "push", "-q", "origin", pr.base);
    w.updateRepo("acme", "gov_repo", (repo) => {
      const p3 = repo.prs.find((x) => x.number === 3);
      p3.headSha = sha;
      p3.reviews.push({ id: 1, user: "acme-checker", state: "APPROVED", commit: sha, submittedAt: new Date().toISOString(), body: "" });
      p3.state = "MERGED"; p3.mergedAt = new Date().toISOString();
      return null;
    });
    return { status: 0, stdout: `approved by acme-checker at ${sha.slice(0, 7)}, merged into ${pr.base}\n`, stderr: "" };
  }],
  ["gov close (again: archive the branch)", () => gov(["close", issueUrl], work())],
];
let ok = true;
const only = process.argv.includes("--only") ? Number(process.argv[process.argv.indexOf("--only") + 1]) : null;
for (const [i, [name, fn]] of steps.entries()) {
  if (only !== null && only !== i + 1) continue;
  const r = fn();
  const tail = (s) => s.trim().split("\n").slice(-40).join("\n");
  console.log(`\n=== ${i + 1}. ${name}: exit ${r.status}`);
  if (r.stdout.trim()) console.log(tail(r.stdout));
  if (r.stderr.trim()) console.log("[stderr]\n" + tail(r.stderr));
  if (r.status !== 0) { ok = false; break; }
}

const after = listing(realGov);
console.log(`\nreal ~/.gov before: ${before}\nreal ~/.gov after:  ${after}\n${before === after ? "UNTOUCHED" : "CHANGED (!)"}`);
if (!KEEP) fs.rmSync(T, { recursive: true, force: true }); else console.log(`kept: ${T}`);
process.exit(ok && before === after ? 0 : 1);
