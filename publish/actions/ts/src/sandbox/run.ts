// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** `gov sandbox ...` wired to the real machine: real git, the real shell, the content this gov carries. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
import { cliBuildIdentity, readCliVersion } from "../cli/main.js";
import { selectSetupContent } from "../setup/create.js";
import { runInteractive, runResult } from "../run-process.js";
import { runSandboxCommand, type SandboxDeps } from "./command.js";
import { layoutOf } from "./layout.js";
import { runSetupPreview } from "./preview.js";

/** The shell to open: GOV_SANDBOX_SHELL if set, else PowerShell on Windows, else $SHELL, else sh. */
export function shellFor(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): { cmd: string; args: string[] } {
  if (env.GOV_SANDBOX_SHELL) return { cmd: env.GOV_SANDBOX_SHELL, args: [] };
  // the prompt says "[sandbox]" (set here, not in a profile: a profile is a script and the default policy may refuse scripts)
  if (platform === "win32") return { cmd: "powershell.exe", args: ["-NoLogo", "-NoExit", "-Command", "function prompt { \"[sandbox] $((Get-Location).Path)> \" }"] };
  return { cmd: env.SHELL || "/bin/sh", args: [] };
}

/** Read one line from the terminal, showing the prompt. Null when the input ends. */
function askLine(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let answered = false;
    rl.question(prompt, (a) => { answered = true; rl.close(); resolve(a); });
    rl.on("close", () => { if (!answered) resolve(null); });
  });
}

export async function runSandbox(argv: readonly string[]): Promise<number> {
  const base: SandboxDeps = {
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
    modelEntry: fileURLToPath(new URL("./fake-model/main.js", import.meta.url)),
    govBin: fileURLToPath(new URL("../cli/bin.js", import.meta.url)),
    version: readCliVersion(),
    now: () => new Date().toISOString(),
    enterShell: (env, cwd) => { const s = shellFor(process.env, process.platform); return runInteractive(s.cmd, s.args, { env, cwd, pgm: "gov-work:sandbox", fn: "shell" }); },
  };
  // THE SETUP PREVIEW: only for a person at a terminal, for a sandbox that does not exist yet, and when not asked to skip it.
  const wantsPreview = argv[1] === "start" && !argv.includes("--no-preview") && !argv.includes("--no-shell")
    && process.stdin.isTTY === true && process.env.GOV_SANDBOX !== "1" && !fs.existsSync(layoutOf(os.homedir()).marker);
  if (!wantsPreview) return runSandboxCommand(argv, base);
  const preview = await runSetupPreview({
    ask: askLine, print: (l) => process.stdout.write(`${l}\n`), today: new Date().toISOString().slice(0, 10),
    color: process.stdout.isTTY === true,
  });
  if (preview === null) return 0;   // stopped: nothing was created
  return runSandboxCommand(argv, { ...base, ...(preview.agents ? { agents: preview.agents } : {}) });
}
