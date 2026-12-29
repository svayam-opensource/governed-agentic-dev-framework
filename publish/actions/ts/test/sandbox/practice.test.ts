// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** What makes the sandbox feel like gov: no questions, no warnings, `gov` on PATH, a safe delete. */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { sandboxEnv } from "../../src/sandbox/env.js";
import { layoutOf } from "../../src/sandbox/layout.js";
import { removeSandbox, renderOrgConfig } from "../../src/sandbox/create.js";
import { writeLaunchers } from "../../src/sandbox/fake-gh/launcher.js";

describe("sandbox: it behaves like gov", () => {
  it("never asks 'Proceed?': gov's own GOV_YES is set for the sandbox's processes only", () => {
    const l = layoutOf(path.join(os.tmpdir(), "x"));
    expect(sandboxEnv(l, {}, "linux").GOV_YES).to.equal("1");
  });

  it("a vault is configured on a name that never resolves, so the banner has no warning", () => {
    const out = renderOrgConfig('github_org: "x"\nservices:\n  vault: ""\n  oidc: ""\n');
    expect(out).to.contain('vault: "https://vault.sandbox.invalid"');
  });

  it("writes a `gov` launcher beside the `gh` one (posix; the .exe on Windows is built the same way)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
    try {
      writeLaunchers({ nodePath: "/n/node", entryPath: "/g/gh.js", dir, platform: "linux" });
      writeLaunchers({ nodePath: "/n/node", entryPath: "/g/bin.js", dir, platform: "linux", name: "gov" });
      expect(fs.readFileSync(path.join(dir, "gh"), "utf8")).to.contain("/g/gh.js");
      expect(fs.readFileSync(path.join(dir, "gov"), "utf8")).to.contain('"/n/node" "/g/bin.js" "$@"');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("a delete that stopped half way can be run again: the marker is removed last, and a half-deleted sandbox is still ours", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "rm-"));
    try {
      const l = layoutOf(home);
      for (const d of ["home", "remotes", "state"]) fs.mkdirSync(path.join(l.root, d), { recursive: true });
      // no marker and no gitconfig, as after a delete that stopped: still recognised by its shape
      expect(removeSandbox(l)).to.deep.equal({ ok: true, existed: true });
      expect(fs.existsSync(l.root)).to.equal(false);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });

  it("refuses a folder that is not ours, even one named like it", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "rm-"));
    try {
      const l = layoutOf(home);
      fs.mkdirSync(l.root, { recursive: true });
      fs.writeFileSync(path.join(l.root, "mine.txt"), "x");
      const r = removeSandbox(l);
      expect(r.ok).to.equal(false);
      expect(fs.existsSync(path.join(l.root, "mine.txt"))).to.equal(true);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});
