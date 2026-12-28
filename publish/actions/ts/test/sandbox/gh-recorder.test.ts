// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The gh recorder (gov sandbox, task T01): redaction, call shapes, finding the real gh without finding itself,
 * the launchers, and one end-to-end run through the launcher exactly as gov would spawn it (PATH x PATHEXT on
 * Windows, via src/win-spawn.ts). No GitHub is touched: "the real gh" is a small node script.
 */
import { expect } from "chai";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnPlan } from "../../src/win-spawn.js";
// @ts-expect-error — plain .mjs dev tool, no declarations by design
import * as rec from "../../scripts/gh-recorder/lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(HERE, "../../scripts/gh-recorder");

describe("gh recorder: redact", () => {
  it("removes GitHub tokens of every prefix", () => {
    const t = ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"].map((p) => `${p}${"a1B2".repeat(8)}`).join(" ");
    expect(rec.redact(`x ${t} y`)).to.equal("x *** *** *** *** *** y");
    expect(rec.redact(`github_pat_${"A1b2_".repeat(8)}`)).to.equal("***");
  });
  it("removes Authorization headers and URL credentials", () => {
    expect(rec.redact("Authorization: Bearer abcdefghijklmnop12345")).to.equal("Authorization: ***");
    expect(rec.redact("https://user:secretpw@github.com/o/r.git")).to.equal("https://***@github.com/o/r.git");
  });
  it("leaves ordinary text alone", () => {
    expect(rec.redact("gh issue view 7 --json number")).to.equal("gh issue view 7 --json number");
  });
});

describe("gh recorder: sanitize", () => {
  it("replaces mapped values, longest first", () => {
    const out = rec.sanitize("princy1511 and princy1511-bot", [["princy1511", "sandbox-you"], ["princy1511-bot", "acme-checker"]]);
    expect(out).to.equal("sandbox-you and acme-checker");
  });
  it("parseMap rejects a pair with no =", () => {
    expect(() => rec.parseMap(["nope"])).to.throw(/real=replacement/);
    expect(rec.parseMap(["a=b"])).to.deep.equal([["a", "b"]]);
  });
});

describe("gh recorder: shapeOf", () => {
  it("collapses numbers, shas and repo names in an api endpoint", () => {
    expect(rec.shapeOf(["api", "--paginate", "repos/acme/app/pulls/7/reviews"]).key).to.equal("api repos/:owner/:repo/pulls/:n/reviews [--paginate]");
    expect(rec.shapeOf(["api", "repos/acme/app/commits/0123abc4567/pulls"]).key).to.equal("api repos/:owner/:repo/commits/:sha/pulls []");
  });
  it("names a graphql call by its operation", () => {
    const s = rec.shapeOf(["api", "graphql", "-f", "query=query ProjectItems($o:String!){a}", "-F", "n=3"]);
    expect(s.operation).to.equal("ProjectItems");
    expect(s.key).to.contain("api graphql <ProjectItems>");
  });
  it("tells a mutation from a query when the operation is unnamed", () => {
    expect(rec.shapeOf(["api", "graphql", "-f", "query=mutation{x}"]).operation).to.match(/^mutation:/);
  });
  it("keeps --json fields and subcommand, drops the issue number", () => {
    expect(rec.shapeOf(["pr", "view", "12", "--json", "number,state"]).key).to.equal("pr view --json:number,state");
    expect(rec.shapeOf(["issue", "create", "--title", "hello", "--label", "x"]).key).to.equal("issue create [--label --title]");
  });
  it("two calls differing only in values are one shape", () => {
    expect(rec.shapeOf(["issue", "view", "1"]).key).to.equal(rec.shapeOf(["issue", "view", "999"]).key);
  });
});

describe("gh recorder: summarize and parseJsonl", () => {
  it("counts shapes and failures; reports a bad line", () => {
    const text = [
      JSON.stringify({ argv: ["issue", "view", "1"], exit: 0 }),
      JSON.stringify({ argv: ["issue", "view", "2"], exit: 1 }),
      "not json",
      JSON.stringify({ argv: ["api", "user"], exit: 0 }),
    ].join("\n");
    const { entries, bad } = rec.parseJsonl(text);
    expect(bad).to.deep.equal([3]);
    const rows = rec.summarize(entries);
    expect(rows.find((r: { key: string }) => r.key === "issue view")).to.include({ count: 2, failures: 1 });
    expect(rows).to.have.length(2);
  });
});

describe("gh recorder: findRealGh", () => {
  // Windows file names are not case-sensitive: PATHEXT says ".EXE", the file is gh.exe.
  const lc = (xs: string[]) => xs.map((x) => x.toLowerCase());
  const mk = (files: string[], markers: string[]) => ({
    isFile: (p: string) => lc(files).includes(p.toLowerCase()),
    exists: (p: string) => lc(markers).includes(p.toLowerCase()),
  });
  it("skips a folder that holds the marker and finds the next gh (posix)", () => {
    const r = rec.findRealGh({
      pathEnv: "/rec:/usr/bin", platform: "linux", pathext: "",
      deps: mk(["/rec/gh", "/usr/bin/gh"], ["/rec/.gh-recorder"]),
    });
    expect(r.path).to.equal("/usr/bin/gh");
  });
  it("walks PATHEXT on Windows and skips the marked folder", () => {
    const r = rec.findRealGh({
      pathEnv: "C:\\rec;C:\\Program Files\\GitHub CLI", platform: "win32", pathext: ".COM;.EXE;.CMD",
      deps: mk(["C:\\rec\\gh.cmd", "C:\\Program Files\\GitHub CLI\\gh.exe"], ["C:\\rec\\.gh-recorder"]),
    });
    expect(String(r.path).toLowerCase()).to.equal("c:\\program files\\github cli\\gh.exe");
  });
  it("returns null and the folders searched when there is no gh", () => {
    const r = rec.findRealGh({ pathEnv: "/a:/b", platform: "linux", pathext: "", deps: mk([], []) });
    expect(r.path).to.equal(null);
    expect(r.searched).to.deep.equal(["/a", "/b"]);
  });
  it("honours skipDirs", () => {
    const r = rec.findRealGh({ pathEnv: "/x:/y", platform: "linux", pathext: "", skipDirs: ["/x"], deps: mk(["/x/gh", "/y/gh"], []) });
    expect(r.path).to.equal("/y/gh");
  });
});

describe("gh recorder: readsStdin", () => {
  it("is true only when stdin carries data", () => {
    expect(rec.readsStdin(["api", "x", "--input", "-"])).to.equal(true);
    expect(rec.readsStdin(["issue", "create", "--body-file", "-"])).to.equal(true);
    expect(rec.readsStdin(["api", "x", "-F", "body=@-"])).to.equal(true);
    expect(rec.readsStdin(["api", "user"])).to.equal(false);
    expect(rec.readsStdin(["issue", "view", "-"])).to.equal(false);
  });
});

describe("gh recorder: windows shim source", () => {
  it("bakes in both paths, escaped for a C# string", () => {
    const src = rec.winShimSource({ nodePath: "C:\\Program Files\\nodejs\\node.exe", entryPath: "C:\\a b\\gh-recorder.mjs" });
    expect(src).to.contain('const string Node = "C:\\\\Program Files\\\\nodejs\\\\node.exe"');
    expect(src).to.contain('"C:\\\\a b\\\\gh-recorder.mjs"');
    expect(src).to.contain("UseShellExecute = false");
  });
});

describe("gh recorder: launchers", () => {
  it("writes a POSIX and a Windows launcher that pass arguments through and keep the exit code", () => {
    const f = rec.launcherFiles({ nodePath: "/n/node", entryPath: "/e/gh-recorder.mjs" });
    expect(f.posix).to.match(/^#!\/bin\/sh\nexec "\/n\/node" "\/e\/gh-recorder\.mjs" "\$@"\n$/);
    expect(f.windows).to.contain('"/n/node" "/e/gh-recorder.mjs" %*');
    expect(f.windows).to.contain("exit /b %ERRORLEVEL%");
    expect(f.windows).to.contain("\r\n");
  });
});

describe("gh recorder: end to end through the launcher", function () {
  this.timeout(30000);
  let dir: string;
  let launchers: string;
  let record: string;
  let fakeReal: string;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghrec-"));
    launchers = path.join(dir, "bin");
    record = path.join(dir, "out", "rec.jsonl");
    fakeReal = path.join(dir, "fake-real-gh.js");
    // "the real gh": echoes its arguments as JSON, prints a token to prove redaction, can fail on demand.
    fs.writeFileSync(fakeReal, [
      "const a = process.argv.slice(2);",
      "let input = ''; if (a.includes('-')) { try { input = require('fs').readFileSync(0, 'utf8'); } catch {} }",
      "process.stdout.write(JSON.stringify({ args: a, input }) + ' ghp_' + 'Zz9Y'.repeat(8) + '\\n');",
      "process.stderr.write('warn line\\n');",
      "process.exit(a.includes('--fail') ? 3 : 0);",
    ].join("\n"));
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, "setup.mjs"), launchers], { encoding: "utf8" });
    expect(r.status, r.stderr).to.equal(0);
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** Run `gh <args>` the way gov does: PATH-first launcher, resolved with gov's own Windows spawn plan. */
  function runGh(args: string[], input?: string) {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${launchers}${path.delimiter}${process.env.PATH ?? ""}`,
      GH_RECORD_FILE: record,
      GH_RECORD_REAL_NODE_SCRIPT: fakeReal,
    };
    const plan = spawnPlan("gh", args, {
      platform: process.platform, env,
      isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
    });
    return spawnSync(plan.file, [...plan.args], { env, encoding: "utf8", input, windowsVerbatimArguments: plan.verbatim });
  }

  it("passes output and exit code through, and records a redacted call", () => {
    const r = runGh(["issue", "view", "7", "--json", "number,state"]);
    expect(r.status).to.equal(0);
    expect(r.stdout).to.contain('"args":["issue","view","7","--json","number,state"]');
    // gh's own output reaches gov unchanged; only the RECORD is redacted.
    expect(r.stdout).to.contain("ghp_");
    expect(r.stderr).to.contain("warn line");
    const lines = fs.readFileSync(record, "utf8").trim().split(/\r?\n/);
    const e = JSON.parse(lines[lines.length - 1]);
    expect(e.argv).to.deep.equal(["issue", "view", "7", "--json", "number,state"]);
    expect(e.exit).to.equal(0);
    expect(e.stdout).not.to.contain("ghp_");
    expect(e.stdout).to.contain("***");
  });

  it("keeps a failing exit code", () => {
    const r = runGh(["issue", "view", "7", "--fail"]);
    expect(r.status).to.equal(3);
    const lines = fs.readFileSync(record, "utf8").trim().split(/\r?\n/);
    expect(JSON.parse(lines[lines.length - 1]).exit).to.equal(3);
  });

  it("records stdin when the call sends it", () => {
    const r = runGh(["api", "repos/o/r/issues", "--input", "-"], '{"title":"hi"}');
    expect(r.status).to.equal(0);
    const lines = fs.readFileSync(record, "utf8").trim().split(/\r?\n/);
    expect(JSON.parse(lines[lines.length - 1]).stdin).to.equal('{"title":"hi"}');
  });

  it("keeps a multi-word argument whole (a title, a graphql query)", () => {
    const q = "query=query Items($o:String!){organization(login:$o){id}}";
    const r = runGh(["issue", "create", "--title", "two words here", "-f", q]);
    expect(r.status, r.stderr).to.equal(0);
    const lines = fs.readFileSync(record, "utf8").trim().split(/\r?\n/);
    const e = JSON.parse(lines[lines.length - 1]);
    expect(e.argv).to.include("two words here");
    expect(e.argv).to.include(q);
  });

  it("keeps an argument with NEWLINES whole (gov's graphql queries are multi-line)", () => {
    const q = "query=query($owner: String!, $number: Int!) {\n  organization(login: $owner) {\n    id\n  }\n}";
    const r = runGh(["api", "graphql", "-f", q]);
    expect(r.status, r.stderr).to.equal(0);
    const lines = fs.readFileSync(record, "utf8").trim().split(/\r?\n/);
    expect(JSON.parse(lines[lines.length - 1]).argv[3]).to.equal(q);
  });

  it("keeps quotes and backslashes in an argument", () => {
    const v = 'say "hi" \\ and C:\\path\\';
    const r = runGh(["issue", "create", "--body", v]);
    expect(r.status, r.stderr).to.equal(0);
    const lines = fs.readFileSync(record, "utf8").trim().split(/\r?\n/);
    expect(JSON.parse(lines[lines.length - 1]).argv[3]).to.equal(v);
  });

  it("refuses to run with no GH_RECORD_FILE", () => {
    const env = { ...process.env, PATH: `${launchers}${path.delimiter}${process.env.PATH ?? ""}` };
    delete env.GH_RECORD_FILE;
    const plan = spawnPlan("gh", ["api", "user"], {
      platform: process.platform, env,
      isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
    });
    const r = spawnSync(plan.file, [...plan.args], { env, encoding: "utf8", windowsVerbatimArguments: plan.verbatim });
    expect(r.status).to.equal(97);
    expect(r.stderr).to.contain("GH_RECORD_FILE");
  });
});
