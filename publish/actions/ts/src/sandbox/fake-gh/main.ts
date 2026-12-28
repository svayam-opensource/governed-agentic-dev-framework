// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The program behind the sandbox's `gh` launcher: `node main.js <gh arguments>`. Reads the sandbox state folder
 * from GOV_SANDBOX_STATE (set by the sandbox for its process tree only) and does what gh would do, offline.
 * It opens no network connection and needs no token.
 */
import * as fs from "node:fs";
import { runGh } from "./router.js";

const stateDir = process.env.GOV_SANDBOX_STATE;
if (!stateDir) {
  process.stderr.write("gh (sandbox): GOV_SANDBOX_STATE is not set. This gh only works inside `gov sandbox`; for the real gh, take the sandbox folder off PATH.\n");
  process.exitCode = 97;
} else {
  const res = runGh(process.argv.slice(2), {
    stateDir,
    cwd: process.cwd(),
    stdin: () => { try { return fs.readFileSync(0, "utf8"); } catch { return ""; /* no stdin: an empty body */ } },
  });
  process.stdout.write(res.stdout);
  process.stderr.write(res.stderr);
  process.exitCode = res.code;
}
