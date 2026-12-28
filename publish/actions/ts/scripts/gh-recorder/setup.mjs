// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Make the recorder's launcher folder:   node scripts/gh-recorder/setup.mjs <folder>
 * It writes `gh` (POSIX) and `gh.cmd` (Windows) plus a marker file, and PRINTS how to put the folder first on
 * PATH for ONE terminal. It changes no profile, no registry and no PATH by itself.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { launcherFiles, winShimSource, MARKER } from "./lib.mjs";

const target = process.argv[2];
if (!target) {
  process.stderr.write("usage: node scripts/gh-recorder/setup.mjs <launcher-folder>\n");
  process.exit(2);
}
const dir = path.resolve(target);
const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), "gh-recorder.mjs");
const files = launcherFiles({ nodePath: process.execPath, entryPath: entry });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, MARKER), "gh recorder launcher folder: findRealGh skips it\n");
fs.writeFileSync(path.join(dir, "gh"), files.posix, { mode: 0o755 });
fs.writeFileSync(path.join(dir, "gh.cmd"), files.windows);
if (process.platform === "win32") {
  // gh.exe first: a .cmd cannot carry a multi-line argument (gov's GraphQL queries are multi-line).
  const csc = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const src = path.join(dir, "gh-shim.cs");
  fs.writeFileSync(src, winShimSource({ nodePath: process.execPath, entryPath: entry }));
  const r = fs.existsSync(csc)
    ? spawnSync(csc, ["/nologo", "/target:exe", `/out:${path.join(dir, "gh.exe")}`, src], { encoding: "utf8" })
    : { status: 1, stdout: "", stderr: `csc.exe not found at ${csc}` };
  fs.rmSync(src, { force: true });
  if (r.status !== 0) {
    process.stderr.write(`WARNING: could not build gh.exe (${(r.stdout + r.stderr).trim()}). Only gh.cmd was written, and it loses multi-line arguments: do not use it for a gov tour.\n`);
  }
}
process.stdout.write(`launchers written to ${dir}\n\nFor THIS terminal only:\n`);
if (process.platform === "win32") {
  process.stdout.write(`  PowerShell:  $env:GH_RECORD_FILE = "<where to record>.jsonl"; $env:PATH = "${dir};" + $env:PATH\n`);
  process.stdout.write(`  Git Bash:    export GH_RECORD_FILE=<where>.jsonl; export PATH="${dir.replace(/\\/g, "/")}:$PATH"\n`);
} else {
  process.stdout.write(`  export GH_RECORD_FILE=<where to record>.jsonl; export PATH="${dir}:$PATH"\n`);
}
process.stdout.write("Record OUTSIDE any repository: the raw file holds real logins and repo names.\n");
