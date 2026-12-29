// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov sandbox start | reset | exit`. Everything it needs from the machine is injected, so the tests run it with no
 * terminal, no real home and no real process of the user's. Every line it prints says SANDBOX.
 *
 * `start` creates the sandbox (or finds the one already there) and opens a SHELL inside it: a child process whose
 * environment is the sandbox's. Leaving that shell (`exit`, or Ctrl-D) is back to the real machine untouched; nothing
 * was exported, written to a profile or added to the system PATH. `gov sandbox exit` deletes the folder.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { checkGit } from "./preflight.js";
import { createSandbox, removeSandbox, type CreateDeps, type Exec } from "./create.js";
import { sandboxEnv } from "./env.js";
import { layoutAt, layoutOf, type Layout } from "./layout.js";
import { approve, status, type ApproveDeps } from "./approve.js";
import type { ApprovedAgent } from "../config/approved-agents.js";

export interface SandboxDeps {
  readonly realHome: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly cwd: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly exec: Exec;
  /** The content this gov carries, or why it cannot be read. */
  readonly content: () => { ok: true; contentDir: string; cleanup: () => void } | { ok: false; lines: readonly string[] };
  readonly nodePath: string;
  readonly ghEntry: string;
  readonly modelEntry?: string;
  /** This gov's own entry (cli/bin.js). */
  readonly govBin?: string;
  /** The AI agents chosen in the setup preview, if one was shown. */
  readonly agents?: readonly ApprovedAgent[];
  readonly version: string;
  readonly now: () => string;
  /** Open a shell in the sandbox environment and wait for it; returns its exit code. */
  readonly enterShell: (env: NodeJS.ProcessEnv, cwd: string) => number;
}

const TAG = "SANDBOX";
const USAGE = "usage: gov sandbox <start|status|approve|reset|exit> [--no-shell] [--no-preview] [<pull-request-number>]";

export function runSandboxCommand(argv: readonly string[], d: SandboxDeps): number {
  const sub = argv[1];
  const noShell = argv.includes("--no-shell");
  // Inside the sandbox os.homedir() is the SANDBOX's home, so the folder is named by GOV_SANDBOX_ROOT, not found from it.
  const l = d.env.GOV_SANDBOX === "1" && d.env.GOV_SANDBOX_ROOT ? layoutAt(d.env.GOV_SANDBOX_ROOT) : layoutOf(d.realHome);
  const say = (s: string): void => d.out(`${TAG} · ${s}`);
  const warn = (s: string): void => d.err(`${TAG} · ${s}`);
  const inside = d.env.GOV_SANDBOX === "1";

  switch (sub) {
    case "start": return start(d, l, say, warn, inside, noShell);
    case "reset": return reset(d, l, say, warn, inside, noShell);
    case "exit": return exitSandbox(d, l, say, warn, inside);
    case "status": case "approve": {
      const ad: ApproveDeps = { layout: l, platform: d.platform, baseEnv: d.env, exec: d.exec, now: d.now };
      const num = argv[2] !== undefined && /^\d+$/.test(argv[2]) ? Number(argv[2]) : null;
      const r = sub === "status" ? status(ad) : approve(ad, num);
      if (!r.ok) { warn(r.why); return 1; }
      for (const line of r.lines) say(line);
      return 0;
    }
    default:
      warn(sub ? `unknown subcommand '${sub}'. ${USAGE}` : USAGE);
      return 2;
  }
}

function ours(l: Layout): boolean { return fs.existsSync(l.marker); }

function make(d: SandboxDeps, l: Layout, say: (s: string) => void, warn: (s: string) => void): boolean {
  const git = d.exec("git", ["--version"], { env: d.env });
  const problem = checkGit(git.status === 0 ? git.stdout : null, d.platform);
  if (problem) { for (const line of problem) warn(line); return false; }
  const content = d.content();
  if (!content.ok) { for (const line of content.lines) warn(line); return false; }
  try {
    say("creating the practice organization Acme. This takes a few seconds.");
    const deps: CreateDeps = {
      layout: l, contentDir: content.contentDir, nodePath: d.nodePath, ghEntry: d.ghEntry, ...(d.modelEntry ? { modelEntry: d.modelEntry } : {}), platform: d.platform,
      baseEnv: d.env, exec: d.exec, now: d.now, version: d.version, ...(d.govBin ? { govBin: d.govBin } : {}), ...(d.agents ? { agents: d.agents } : {}),
    };
    const r = createSandbox(deps);
    if (!r.ok) { warn(`could not create the sandbox: ${r.why}`); warn("nothing was left behind."); return false; }
    return true;
  } finally {
    content.cleanup();
  }
}

function open(d: SandboxDeps, l: Layout, say: (s: string) => void, noShell: boolean): number {
  const env = sandboxEnv(l, d.env, d.platform);
  say(`the sandbox is ready: ${l.root}`);
  say("In here gov runs for real, but offline: no GitHub, no account, no token. Your real setup is not touched.");
  if (noShell) {
    say("--no-shell: no shell was opened. Nothing is set in your terminal.");
    return 0;
  }
  say("opening a shell in the sandbox. Type `exit` to come back to your normal terminal; `gov sandbox exit` deletes the sandbox.");
  const code = d.enterShell(env, l.home);
  say("you are back in your normal terminal. The sandbox is still there: `gov sandbox start` returns, `gov sandbox exit` deletes it.");
  return code === 127 ? 1 : 0;
}

function start(d: SandboxDeps, l: Layout, say: (s: string) => void, warn: (s: string) => void, inside: boolean, noShell: boolean): number {
  if (inside) { say("you are already inside the sandbox. `gov sandbox exit` deletes it; type `exit` to leave this shell."); return 0; }
  if (fs.existsSync(l.root) && !ours(l)) {
    warn(`${l.root} exists but gov did not make it. It was not touched. Move it away, then run this again.`);
    return 1;
  }
  if (ours(l)) say("a sandbox is already here. Going back into it (`gov sandbox reset` starts it again from scratch).");
  else if (!make(d, l, say, warn)) return 1;
  return open(d, l, say, noShell);
}

function reset(d: SandboxDeps, l: Layout, say: (s: string) => void, warn: (s: string) => void, inside: boolean, noShell: boolean): number {
  if (standingIn(d, l, warn, inside, "start it again from scratch")) return 1;
  const gone = removeSandbox(l);
  if (!gone.ok) { warn(gone.why); return 1; }
  if (!make(d, l, say, warn)) return 1;
  say("the sandbox was deleted and created again, as new.");
  if (inside) return 0;
  return open(d, l, say, noShell);
}

/** Deleting the folder under a shell that is standing in it fails on Windows and strands a shell on the others: say so first, touch nothing. */
function standingIn(d: SandboxDeps, l: Layout, warn: (s: string) => void, inside: boolean, what: string): boolean {
  const rel = path.relative(l.root, d.cwd);
  const here = inside || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (!here) return false;
  warn(`this terminal is inside the sandbox, so it cannot ${what} now. Nothing was changed.`);
  warn("Type `exit` to leave the sandbox shell, make sure your normal terminal is not inside the sandbox folder (cd ~), then run it again.");
  return true;
}

function exitSandbox(d: SandboxDeps, l: Layout, say: (s: string) => void, warn: (s: string) => void, inside: boolean): number {
  if (standingIn(d, l, warn, inside, "be deleted")) return 1;
  const gone = removeSandbox(l);
  if (!gone.ok) { warn(gone.why); return 1; }
  if (!gone.existed) { say("there is no sandbox to delete."); return 0; }
  say(`deleted ${l.root}. Nothing of the sandbox is left on this machine.`);
  if (inside) say("this shell is still the sandbox's: type `exit` to go back to your normal terminal.");
  return 0;
}
