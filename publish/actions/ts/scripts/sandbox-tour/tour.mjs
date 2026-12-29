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

const projDir = (n, slug) => path.join(l.orgDir, "projects", `PRJ-${n}-${slug}`, "gov_repo");
const A = () => projDir(1, "make-the-policy-ours");
const C = () => projDir(2, "update-the-user-guide");
const Bd = () => path.join(l.orgDir, "projects", "PRJ-3-add-a-greeting-page");
const BG = () => path.join(Bd(), "gov_repo");           // the governance repo of project B
const BC = () => path.join(Bd(), "greeting-site");      // its code repository
const url = {};
const issue = (key, dir, title) => () => { const r = gov(["issue", "--title", title], dir()); url[key] = (r.stdout.match(/https:\/\/\S+\/issues\/\d+/) ?? [])[0]; return r; };
const commitPush = (dir, msg) => () => {
  git(dir(), "add", "-A"); git(dir(), "commit", "-q", "-m", msg);
  const b = git(dir(), "branch", "--show-current").trim();
  git(dir(), "push", "-q", "-u", "origin", b);
  return { status: 0, stdout: `pushed ${b}\n`, stderr: "" };
};
const edit = (text, fn) => () => { fn(); return { status: 0, stdout: `${text}\n`, stderr: "" }; };
/** a step that must FAIL, with this text in its output (the policy doing its job) */
const mustBlock = (args, dir, text) => () => {
  const r = gov(args(), dir());
  const said = r.stdout + r.stderr;
  return { ...r, status: r.status !== 0 && said.includes(text) ? 0 : 1, stdout: said, stderr: "" };
};
const mustSay = (args, re, dir) => () => { const r = gov(args, dir ? dir() : undefined); if (!re.test(r.stdout + r.stderr)) r.status = 1; return r; };

const steps = [
  ["gov sandbox start --no-shell", () => gov(["sandbox", "start", "--no-shell"], fakeReal, outerEnv)],
  ["gov sandbox status", () => gov(["sandbox", "status"])],
  ["gov list (the practice projects are there)", mustSay(["list"], /PRJ-1 · Make the policy ours[\s\S]*Update the user guide/)],
  ["gov rules report (no organization rule yet)", mustSay(["rules", "report"], /0 organization/)],

  // PART 1 - project A: the learner writes the organization's first rule
  ["A: gov work", () => gov(["work", "--project=PRJ-1", "--no-launch"])],
  ["A: gov issue", issue("a", A, "Our first rule")],
  ["A: gov task", () => gov(["task", url.a], A())],
  ["A: write the clause", edit("clause 9 written", () => fs.appendFileSync(path.join(A(), "policies", "org-policy.md"),
    "\n## 9. Review note\n\nA project is closed only after its knowledge folder holds a short review note: `knowledge/review-note.md`.\n"))],
  ["A: gov rules propose (the practice model reads it)", mustSay(["rules", "propose"], /added 1/, A)],
  ["A: commit + push", commitPush(A, "Our first rule")],
  ["A: gov merge", () => gov(["merge", url.a], A())],
  ["A: gov close (opens the policy pull request)", () => gov(["close", url.a], A())],
  ["gov sandbox status (a pull request waits)", mustSay(["sandbox", "status"], /next: gov sandbox approve/)],
  ["gov sandbox approve", () => gov(["sandbox", "approve"])],
  ["A: gov close (again: archive)", () => gov(["close", url.a], A())],
  ["gov rules report (one organization rule now)", mustSay(["rules", "report"], /1 organization/)],

  // PART 2 - project C: ordinary work, and the learner's own rule stops it
  ["C: gov work --seed (starts the second project, on the governance as it is now)", () => gov(["work", "--project=PRJ-2", "--seed", "--no-launch"])],
  ["C: gov issue", issue("c", C, "Fix a typo in the user guide")],
  ["C: gov task", () => gov(["task", url.c], C())],
  ["C: edit the user guide", edit("user guide edited", () => fs.appendFileSync(path.join(C(), "README.md"), "\nA small fix.\n"))],
  ["C: commit + push", commitPush(C, "Fix a typo")],
  ["C: gov merge", () => gov(["merge", url.c], C())],
  ["C: gov close is BLOCKED by GOV-ACME-001", mustBlock(() => ["close", url.c], C, "GOV-ACME-001")],
  ["C: gov issue (the review note)", issue("n", C, "Write the review note")],
  ["C: gov task (the review note)", () => gov(["task", url.n], C())],
  ["C: write the review note", edit("review note written", () => {
    const kd = path.join(C(), "projects", "PRJ-2-update-the-user-guide", "knowledge");
    fs.mkdirSync(kd, { recursive: true });
    fs.writeFileSync(path.join(kd, "review-note.md"), "# Review note\n\nChecked.\n");
  })],
  ["C: commit + push (the note)", commitPush(C, "Write the review note")],
  ["C: gov merge (the note)", () => gov(["merge", url.n], C())],
  ["C: gov close passes now", () => gov(["close", url.c], C())],
  ["gov sandbox approve (the close pull request)", () => gov(["sandbox", "approve"])],
  ["C: gov close (again: archive)", () => gov(["close", url.c], C())],
  // PART 3 - project B: real code work in a code repository, and the same rule meets it
  ["B: gov work --seed (a project with a code repository)", () => gov(["work", "--project=PRJ-3", "--seed", "--no-launch"])],
  ["B: gov issue", issue("b", BG, "Add a greeting page")],
  ["B: gov task (a sub-branch in the governance repo and in the code repo)", () => gov(["task", url.b], BG())],
  ["B: write greeting.html in the code repo", edit("greeting.html written", () => fs.writeFileSync(path.join(BC(), "greeting.html"), "<!doctype html>\n<h1>Hello from Acme</h1>\n"))],
  ["B: commit + push (code repo)", commitPush(BC, "Add the greeting page")],
  ["B: gov merge (both repos)", () => gov(["merge", url.b], BG())],
  ["B: gov close is BLOCKED by GOV-ACME-001", mustBlock(() => ["close", url.b], BG, "GOV-ACME-001")],
  ["B: gov issue (the review note)", issue("bn", BG, "Write the review note")],
  ["B: gov task (the review note)", () => gov(["task", url.bn], BG())],
  ["B: write the review note", edit("review note written", () => {
    const kd = path.join(BG(), "projects", "PRJ-3-add-a-greeting-page", "knowledge");
    fs.mkdirSync(kd, { recursive: true });
    fs.writeFileSync(path.join(kd, "review-note.md"), "# Review note\n\nChecked.\n");
  })],
  ["B: commit + push (the note)", commitPush(BG, "Write the review note")],
  ["B: gov merge (the note)", () => gov(["merge", url.bn], BG())],
  ["B: gov close passes now", () => gov(["close", url.b], BG())],
  ["gov sandbox approve (project B's close pull request)", () => gov(["sandbox", "approve"])],
  ["B: gov close (again: archive)", () => gov(["close", url.b], BG())],
  ["gov sandbox status (done)", mustSay(["sandbox", "status"], /next: done/)],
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
