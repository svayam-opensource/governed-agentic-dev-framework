// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** `gov sandbox ...` wired to the real machine: real git, the real shell, the content this gov carries. */
import * as os from "node:os";
import { fileURLToPath } from "node:url";
import { cliBuildIdentity, readCliVersion } from "../cli/main.js";
import { selectSetupContent } from "../setup/create.js";
import { runInteractive, runResult } from "../run-process.js";
import { runSandboxCommand } from "./command.js";

/** The shell to open: GOV_SANDBOX_SHELL if set, else PowerShell on Windows, else $SHELL, else sh. */
export function shellFor(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): { cmd: string; args: string[] } {
  if (env.GOV_SANDBOX_SHELL) return { cmd: env.GOV_SANDBOX_SHELL, args: [] };
  if (platform === "win32") return { cmd: "powershell.exe", args: ["-NoLogo"] };
  return { cmd: env.SHELL || "/bin/sh", args: [] };
}

export function runSandbox(argv: readonly string[]): number {
  return runSandboxCommand(argv, {
    realHome: os.homedir(),
    env: process.env,
    platform: process.platform,
    cwd: process.cwd(),
    out: (l) => process.stdout.write(`${l}\n`),
    err: (l) => process.stderr.write(`${l}\n`),
    exec: (cmd, args, o) => runResult(cmd, args, { ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env, pgm: "gov-work:sandbox", fn: "exec" }),
    content: () => {
      const sel = selectSetupContent(cliBuildIdentity(), {}, () => { throw new Error("the sandbox never fetches content"); }, { verb: "setup", line: "gov sandbox start" });
      return sel.ok ? { ok: true, contentDir: sel.contentDir, cleanup: sel.cleanup } : { ok: false, lines: sel.lines };
    },
    nodePath: process.execPath,
    ghEntry: fileURLToPath(new URL("./fake-gh/main.js", import.meta.url)),
    govBin: fileURLToPath(new URL("../cli/bin.js", import.meta.url)),
    version: readCliVersion(),
    now: () => new Date().toISOString(),
    enterShell: (env, cwd) => { const s = shellFor(process.env, process.platform); return runInteractive(s.cmd, s.args, { env, cwd, pgm: "gov-work:sandbox", fn: "shell" }); },
  });
}
