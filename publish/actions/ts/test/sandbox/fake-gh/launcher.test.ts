// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The launcher: files, no drift from the recorder's, and the real thing end to end (needs `tsc` output in lib/esm). */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launcherFiles, winShimSource, writeLaunchers } from "../../../src/sandbox/fake-gh/launcher.js";
import { launcherFiles as recFiles, winShimSource as recShim } from "../../../scripts/gh-recorder/lib.mjs";
import { Store } from "../../../src/sandbox/fake-gh/store.js";
import { World } from "../../../src/sandbox/fake-gh/world.js";
import { defaultSeed } from "./helpers.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MAIN = path.join(ROOT, "lib", "esm", "sandbox", "fake-gh", "main.js");
const WIN = process.platform === "win32";

function csc(src: string, out: string): string | null {
  const exe = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  if (!fs.existsSync(exe)) return `csc.exe not found at ${exe}`;
  const r = spawnSync(exe, ["/nologo", "/target:exe", `/out:${out}`, src], { encoding: "utf8" });
  return r.status === 0 ? null : (r.stdout + r.stderr).trim();
}

describe("fake gh launcher: files", () => {
  const input = { nodePath: "/n/node", entryPath: "/e/main.js" };
  it("does not drift from the recorder's launchers (same design, two copies)", () => {
    expect(launcherFiles(input)).to.deep.equal(recFiles(input));
    expect(winShimSource(input)).to.equal(recShim(input));
  });
  it("writes the marker, the POSIX script, and on Windows gh.cmd; reports a missing compiler", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lau-"));
    try {
      const w = writeLaunchers({ ...input, dir, platform: "win32" });
      expect(w).to.have.length(1);
      expect(w[0]).to.match(/could not build gh\.exe/);
      expect(fs.existsSync(path.join(dir, ".gh-recorder"))).to.equal(true);
      expect(fs.readFileSync(path.join(dir, "gh"), "utf8")).to.match(/^#!\/bin\/sh/);
      expect(fs.existsSync(path.join(dir, "gh-shim.cs")), "the C# source is removed").to.equal(false);
      expect(writeLaunchers({ ...input, dir: path.join(dir, "p"), platform: "linux" })).to.deep.equal([]);
      expect(fs.existsSync(path.join(dir, "p", "gh.cmd"))).to.equal(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("fake gh launcher: end to end", function () {
  this.timeout(60000);
  let dir = "";
  let state = "";
  before(function () {
    if (!fs.existsSync(MAIN)) this.skip(); // `npm run build` (tsc) first
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lau-e2e-"));
    state = path.join(dir, "state");
    fs.mkdirSync(state);
    defaultSeed(new World({ store: new Store(state), now: () => "2026-01-01T00:00:00Z" }));
    const warn = writeLaunchers({ nodePath: process.execPath, entryPath: MAIN, dir: path.join(dir, "bin"), platform: process.platform, compile: csc });
    expect(warn).to.deep.equal([]);
  });
  after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  /** Runs `gh` by NAME with the launcher folder first on PATH, as gov does. */
  const gh = (args: string[], env: Record<string, string> = { GOV_SANDBOX_STATE: state }) => {
    const bin = path.join(dir, "bin");
    const r = spawnSync("gh", args, {
      encoding: "utf8", shell: false,
      env: { ...process.env, ...env, PATH: bin + path.delimiter + (process.env.PATH ?? ""), PATHEXT: process.env.PATHEXT ?? "" },
    });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  it("answers api user, with no network and no token", () => {
    const r = gh(["api", "user", "--jq", ".login"], { GOV_SANDBOX_STATE: state, GH_TOKEN: "", GITHUB_TOKEN: "", HTTPS_PROXY: "http://127.0.0.1:9" });
    expect(r).to.deep.equal({ code: 0, stdout: "sandbox-you\n", stderr: "" });
  });
  it("keeps a multi-line, quoted graphql argument whole (the reason Windows needs gh.exe)", () => {
    const q = 'query {\n  organization(login: "acme") {\n    projectV2(number: 3) {\n      id title\n    }\n  }\n}';
    const r = gh(["api", "graphql", "-f", `query=${q}`]);
    expect(r.stderr).not.to.match(/sandbox\): this graphql query/);
    expect(r.code).to.equal(0);
    expect(JSON.parse(r.stdout).data.organization.projectV2.title).to.be.a("string");
  });
  it("keeps the exit code and stderr of a designed failure", () => {
    const r = gh(["api", "repos/acme/nope"]);
    expect(r.code).to.equal(1);
    expect(r.stderr).to.equal("gh: Not Found (HTTP 404)\n");
  });
  it("refuses to run outside a sandbox (no GOV_SANDBOX_STATE): exit 97, no state touched", () => {
    const r = gh(["api", "user"], { GOV_SANDBOX_STATE: "" });
    expect(r.code).to.equal(97);
    expect(r.stderr).to.match(/GOV_SANDBOX_STATE is not set/);
    expect(r.stdout).to.equal("");
  });
  it(WIN ? "on Windows the launcher found first is gh.exe" : "on POSIX the launcher is an executable script", () => {
    const bin = path.join(dir, "bin");
    if (WIN) expect(fs.existsSync(path.join(bin, "gh.exe"))).to.equal(true);
    else expect(fs.statSync(path.join(bin, "gh")).mode & 0o111).to.not.equal(0);
  });
});
