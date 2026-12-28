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
import { launcherFiles, MARKER } from "./lib.mjs";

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
process.stdout.write(`launchers written to ${dir}\n\nFor THIS terminal only:\n`);
if (process.platform === "win32") {
  process.stdout.write(`  PowerShell:  $env:GH_RECORD_FILE = "<where to record>.jsonl"; $env:PATH = "${dir};" + $env:PATH\n`);
  process.stdout.write(`  Git Bash:    export GH_RECORD_FILE=<where>.jsonl; export PATH="${dir.replace(/\\/g, "/")}:$PATH"\n`);
} else {
  process.stdout.write(`  export GH_RECORD_FILE=<where to record>.jsonl; export PATH="${dir}:$PATH"\n`);
}
process.stdout.write("Record OUTSIDE any repository: the raw file holds real logins and repo names.\n");
