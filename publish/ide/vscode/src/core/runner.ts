// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * How the plugin runs a process. One seam, so mocha can hand the gov client a stub and no test needs gov,
 * GitHub or an editor.
 */
import { spawn } from "node:child_process";

export interface RunResult {
  /** null when the process never ran or was killed. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** The executable was not found (ENOENT, or the Windows shell's "not recognized"). */
  readonly notFound: boolean;
}

export interface RunOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  /** Progress lines as they arrive. gov writes its progress to stderr and only the JSON answer to stdout. */
  readonly onStderr?: (chunk: string) => void;
}

export interface ProcessRunner {
  run(cmd: string, args: readonly string[], opts?: RunOptions): Promise<RunResult>;
}

/** Quote one argument for cmd.exe. Arguments the plugin passes are ids and flags, validated by the client. */
function winQuote(a: string): string {
  return /^[A-Za-z0-9._=:\\/-]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`;
}

/**
 * The real runner. On Windows, gov is an npm shim (`gov.cmd`), which Node can only start through a shell.
 */
export function nodeRunner(platform: NodeJS.Platform = process.platform): ProcessRunner {
  return {
    run(cmd, args, opts = {}) {
      return new Promise((resolve) => {
        const win = platform === "win32";
        let stdout = "";
        let stderr = "";
        let settled = false;
        const done = (r: RunResult) => { if (!settled) { settled = true; resolve(r); } };
        let child;
        try {
          child = win
            ? spawn([winQuote(cmd), ...args.map(winQuote)].join(" "), { cwd: opts.cwd, shell: true, windowsHide: true })
            : spawn(cmd, [...args], { cwd: opts.cwd });
        } catch (e) {
          done({ code: null, stdout, stderr: String(e), notFound: (e as NodeJS.ErrnoException)?.code === "ENOENT" });
          return;
        }
        const timer = opts.timeoutMs ? setTimeout(() => child.kill(), opts.timeoutMs) : undefined;
        child.stdout?.setEncoding("utf8");
        child.stderr?.setEncoding("utf8");
        child.stdout?.on("data", (c: string) => { stdout += c; });
        child.stderr?.on("data", (c: string) => { stderr += c; opts.onStderr?.(c); });
        child.on("error", (e: NodeJS.ErrnoException) => {
          if (timer) clearTimeout(timer);
          done({ code: null, stdout, stderr: stderr || e.message, notFound: e.code === "ENOENT" });
        });
        child.on("close", (code) => {
          if (timer) clearTimeout(timer);
          // cmd.exe says "is not recognized" and exits 1 rather than failing to spawn.
          const winMissing = win && code === 1 && stdout === "" && /is not recognized as an internal or external command/i.test(stderr);
          done({ code, stdout, stderr, notFound: winMissing });
        });
      });
    },
  };
}
