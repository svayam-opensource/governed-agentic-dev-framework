#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The recorder itself: stands in for `gh`, runs the real one, writes the call down, passes everything through.
 * See lib.mjs for why it exists and how it protects what it sees.
 *
 *   GH_RECORD_FILE              required. JSON-lines file the calls are appended to. No default, on purpose.
 *   GH_RECORD_REAL_NODE_SCRIPT  tests only: run this node script as "the real gh" (the same on every OS).
 *
 * It never changes what gh prints or its exit code, so gov behaves exactly as with the real gh.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { redact, redactArgv, findRealGh, readsStdin } from "./lib.mjs";

const argv = process.argv.slice(2);
const recordFile = process.env.GH_RECORD_FILE;
if (!recordFile) {
  process.stderr.write("gh-recorder: GH_RECORD_FILE is not set; refusing to run (it would record nowhere). Unset the recorder's PATH entry to use gh normally.\n");
  process.exit(97);
}

let cmd;
let cmdArgs;
const testScript = process.env.GH_RECORD_REAL_NODE_SCRIPT;
if (testScript) {
  cmd = process.execPath;
  cmdArgs = [testScript, ...argv];
} else {
  const found = findRealGh({
    pathEnv: process.env.PATH ?? process.env.Path ?? "",
    platform: process.platform,
    pathext: process.env.PATHEXT,
    deps: {
      isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; /* not there: keep looking on PATH */ } },
      exists: (p) => { try { fs.accessSync(p); return true; } catch { return false; /* no marker here: not the recorder's folder */ } },
    },
  });
  if (!found.path) {
    process.stderr.write(`gh-recorder: the real gh was not found on PATH (searched ${found.searched.length} folders). Install gh first.\n`);
    process.exit(96);
  }
  if (/\.(cmd|bat)$/i.test(found.path)) {
    process.stderr.write(`gh-recorder: the real gh is a ${path.extname(found.path)} file (${found.path}); only an executable is supported. Set GH_RECORD_REAL_NODE_SCRIPT or install gh.exe.\n`);
    process.exit(95);
  }
  cmd = found.path;
  cmdArgs = argv;
}

let stdin = null;
const spawnOpts = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true };
const t0 = Date.now();
let res;
if (readsStdin(argv)) {
  try { stdin = fs.readFileSync(0, "utf8"); } catch { stdin = ""; /* stdin closed or empty: record it as empty */ }
  res = spawnSync(cmd, cmdArgs, { ...spawnOpts, input: stdin, stdio: ["pipe", "pipe", "pipe"] });
} else {
  res = spawnSync(cmd, cmdArgs, { ...spawnOpts, stdio: ["inherit", "pipe", "pipe"] });
}
const ms = Date.now() - t0;
const stdout = res.stdout ?? "";
const stderr = res.stderr ?? (res.error ? String(res.error.message) : "");
const exit = typeof res.status === "number" ? res.status : 1;

const entry = {
  t: new Date().toISOString(),
  ms,
  platform: process.platform,
  argv: redactArgv(argv),
  cwd: process.cwd(),
  stdin: stdin === null ? null : redact(stdin),
  exit,
  stdout: redact(stdout),
  stderr: redact(stderr),
};
try {
  fs.mkdirSync(path.dirname(path.resolve(recordFile)), { recursive: true });
  fs.appendFileSync(recordFile, `${JSON.stringify(entry)}\n`);
} catch (e) {
  process.stderr.write(`gh-recorder: could not write ${recordFile}: ${e.message}\n`);
}

process.stdout.write(stdout);
process.stderr.write(stderr);
process.exit(exit);
