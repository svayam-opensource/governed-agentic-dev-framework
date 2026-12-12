// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
//
// NEVER WRAP A WRAPPER (PRJ-121 F230, Policy Owner ruling 2026-12-10).
//
// A reinstall over a machine install.sh had already set up asked `command -v gov`, got the wrapper the last
// install wrote in ~/.local/bin, and wrote a NEW wrapper whose target was itself. `exec` in a circle: the
// installer hung at its own `gov --version`, twice on the Policy Owner's Mac (2026-12-09, 2026-12-10).
//
// These tests run install.sh's own functions (cut out of the script by name) in bash against a fake HOME:
// an npm global bin with a real `gov`, and ~/.local/bin already holding a wrapper. Every bash run has a
// timeout, so a loop fails the test instead of hanging the suite.
import { expect } from "chai";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const sh = fs.readFileSync(fileURLToPath(new URL("../../../../../install.sh", import.meta.url)), "utf8");

/** The text of a top-level `name() { … }` in install.sh, one-line or multi-line. */
function fn(name: string): string {
  const one = new RegExp(`^${name}\\(\\) \\{.*\\}$`, "m").exec(sh);
  if (one) return one[0];
  const many = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, "m").exec(sh);
  if (!many) throw new Error(`install.sh has no ${name}() function`);
  return many[0];
}
const marker = /^MARKER=.*$/m.exec(sh)![0];
const lib = [marker, ...["is_installer_wrapper", "real_gov_bin", "write_wrapper"].map(fn)].join("\n");

interface Box { readonly home: string; readonly npmBin: string; readonly localBin: string; readonly realGov: string }

function box(): Box {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "f230-"));
  const npmBin = path.join(home, "npm-global", "bin");
  const localBin = path.join(home, ".local", "bin");
  fs.mkdirSync(npmBin, { recursive: true });
  fs.mkdirSync(localBin, { recursive: true });
  const realGov = path.join(npmBin, "gov");
  fs.writeFileSync(realGov, "#!/bin/sh\necho 'gov 9.9.9'\n", { mode: 0o755 });
  return { home, npmBin, localBin, realGov };
}

/** Run `script` after install.sh's functions, with ~/.local/bin FIRST on PATH (as on the Policy Owner's Mac). */
function bash(b: Box, script: string, npmPrefix = path.dirname(b.npmBin)) {
  const r = spawnSync("bash", ["-c", `${lib}\nnpm() { [ "$1 $2" = "prefix -g" ] && echo "${npmPrefix}"; }\nNODE_DIR="${b.home}/node"\n${script}`], {
    encoding: "utf8",
    timeout: 10_000,
    env: { HOME: b.home, PATH: `${b.localBin}:${b.npmBin}:/usr/bin:/bin` },
  });
  expect(r.error, "bash timed out — a wrapper is looping").to.equal(undefined);
  return r;
}

// install.sh is the POSIX installer (Windows runs install.ps1), so its functions are run in bash off Windows only.
(process.platform === "win32" ? describe.skip : describe)("install.sh never writes a wrapper that runs itself (PRJ-121 F230)", () => {
  it("finds the gov npm installed, not the wrapper the last install left first on PATH", () => {
    const b = box();
    // The last install's (good) wrapper — the very thing `command -v gov` used to answer with.
    expect(bash(b, `write_wrapper "${b.localBin}" "${b.realGov}"`).status).to.equal(0);
    expect(bash(b, "command -v gov").stdout.trim()).to.equal(path.join(b.localBin, "gov"));
    expect(bash(b, "real_gov_bin").stdout.trim()).to.equal(b.realGov);
  });

  it("without npm's prefix, takes the first gov on PATH that the installer did not write", () => {
    const b = box();
    bash(b, `write_wrapper "${b.localBin}" "${b.realGov}"`);
    expect(bash(b, "real_gov_bin", "").stdout.trim()).to.equal(b.realGov);
  });

  it("a reinstall over a working wrapper writes a working wrapper — twice in a row", () => {
    const b = box();
    for (let i = 0; i < 2; i++) {
      const r = bash(b, `write_wrapper "${b.localBin}" "$(real_gov_bin)" && "${b.localBin}/gov" --version`);
      expect(r.status, r.stderr).to.equal(0);
      expect(r.stdout.trim()).to.equal("gov 9.9.9");
    }
    expect(fs.readFileSync(path.join(b.localBin, "gov"), "utf8")).to.include(`exec "${b.realGov}"`);
  });

  it("refuses a target that is the wrapper itself, or any installer wrapper, and leaves the old one alone", () => {
    const b = box();
    bash(b, `write_wrapper "${b.localBin}" "${b.realGov}"`);
    const before = fs.readFileSync(path.join(b.localBin, "gov"), "utf8");
    expect(bash(b, `write_wrapper "${b.localBin}" "${b.localBin}/gov"`).status, "itself").to.not.equal(0);
    const other = path.join(b.home, "other");
    fs.mkdirSync(other);
    fs.copyFileSync(path.join(b.localBin, "gov"), path.join(other, "gov"));
    expect(bash(b, `write_wrapper "${b.localBin}" "${other}/gov"`).status, "another wrapper").to.not.equal(0);
    expect(bash(b, `write_wrapper "${b.localBin}" ""`).status, "no target").to.not.equal(0);
    expect(fs.readFileSync(path.join(b.localBin, "gov"), "utf8")).to.equal(before);
  });
});

describe("install.sh: the install step asks for the real gov (PRJ-121 F230)", () => {
  it("the install step asks real_gov_bin, never `command -v gov`", () => {
    const code = sh.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    expect(code).to.not.match(/command -v gov\b/);
    expect(sh).to.match(/gov_bin="\$\(real_gov_bin \|\| true\)"/);
  });
});
