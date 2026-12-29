// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The offline tour: gov's real code against the fake gh, with no network, from `gov sandbox start` to an archived
 * project (what a person does in the sandbox, step by step):
 *   node scripts/sandbox-tour/tour.mjs [--keep]
 * Needs `tsc` output in lib/esm. Everything happens in a temp folder standing in for the user's home; the script also
 * compares a listing of the REAL ~/.gov before and after, to prove it was not touched.
 * Exit 0 = the tour ran to the end; 1 = it stopped (the output says where).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const TS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LIB = path.join(TS, "lib", "esm");
const BIN = path.join(LIB, "cli", "bin.js");
const KEEP = process.argv.includes("--keep");
const imp = (p) => import(pathToFileURL(path.join(LIB, p)).href);
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", ...o });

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
const fakeReal = path.join(T, "realhome");          // stands in for the user's home
fs.mkdirSync(fakeReal, { recursive: true });
console.log(`tour folder: ${T}`);

const { layoutOf } = await imp("sandbox/layout.js");
const { sandboxEnv } = await imp("sandbox/env.js");
const l = layoutOf(fakeReal);
const outerEnv = { ...process.env, HOME: fakeReal, USERPROFILE: fakeReal, GH_TOKEN: "", GITHUB_TOKEN: "" };
const inEnv = sandboxEnv(l, outerEnv, process.platform);   // what the sandbox's shell would have
const gov = (args, cwd = l.home, env = inEnv) => run(process.execPath, [BIN, ...args], { cwd, env, input: "", timeout: 300000 });
const git = (cwd, ...a) => { const r = run("git", a, { cwd, env: inEnv }); if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r.stdout; };

let issueUrl = "";
const work = () => path.join(l.orgDir, "projects", "PRJ-1-make-the-policy-ours", "gov_repo");
const steps = [
  ["gov sandbox start --no-shell", () => gov(["sandbox", "start", "--no-shell"], fakeReal, outerEnv)],
  ["gov sandbox status", () => gov(["sandbox", "status"])],
  ["gov list (the practice project is already there)", () => { const r = gov(["list"]); if (!/PRJ-1 · Make the policy ours/.test(r.stdout + r.stderr)) { r.status = 1; } return r; }],
  ["gov work (join, no launch)", () => gov(["work", "--project=PRJ-1", "--no-launch"])],
  ["gov issue", () => { const r = gov(["issue", "--title", "Put our name on the policy"], work()); issueUrl = (r.stdout.match(/https:\/\/\S+\/issues\/\d+/) ?? [])[0]; return r; }],
  ["gov task", () => gov(["task", issueUrl], work())],
  ["edit the title page", () => {
    const f = path.join(work(), "policies", "policy-document.yaml");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace('title: "Development and Operations Policy"', 'title: "Acme Development and Operations Policy"'));
    // the practice rule GOV-ACME-002: a project closes only with a review note in its knowledge folder
    const kd = path.join(work(), "projects", "PRJ-1-make-the-policy-ours", "knowledge");
    fs.mkdirSync(kd, { recursive: true });
    fs.writeFileSync(path.join(kd, "review-note.md"), "# Review note\n\nThe policy now carries our name.\n");
    return { status: 0, stdout: "title page edited, review note written\n", stderr: "" };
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
  ["gov sandbox status (a pull request waits)", () => gov(["sandbox", "status"])],
  ["gov sandbox approve", () => gov(["sandbox", "approve"])],
  ["gov close (again: archive the branch)", () => gov(["close", issueUrl], work())],
  ["gov sandbox status (archived: done)", () => { const r = gov(["sandbox", "status"]); if (!/next: done/.test(r.stdout)) r.status = 1; return r; }],
  ["gov sandbox exit", () => gov(["sandbox", "exit"], fakeReal, outerEnv)],
];
let ok = true;
for (const [i, [name, fn]] of steps.entries()) {
  const r = fn();
  const tail = (s) => s.trim().split("\n").slice(-40).join("\n");
  console.log(`\n=== ${i + 1}. ${name}: exit ${r.status}`);
  if (r.stdout.trim()) console.log(tail(r.stdout));
  if (r.stderr.trim()) console.log("[stderr]\n" + tail(r.stderr));
  if (r.status !== 0) { ok = false; break; }
}
if (ok && fs.existsSync(l.root)) { console.log("\nthe sandbox folder is still there after `gov sandbox exit`"); ok = false; }

const after = listing(realGov);
console.log(`\nreal ~/.gov before: ${before}\nreal ~/.gov after:  ${after}\n${before === after ? "UNTOUCHED" : "CHANGED (!)"}`);
if (!KEEP) fs.rmSync(T, { recursive: true, force: true }); else console.log(`kept: ${T}`);
process.exit(ok && before === after ? 0 : 1);
