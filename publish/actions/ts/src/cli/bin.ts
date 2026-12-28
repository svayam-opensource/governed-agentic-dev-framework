#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
// The `gov` executable entry (Node/TS) — the project and workspace CLI of the Governed Agentic
// Development Framework. It manages projects, workspaces and org registration, and shows the context
// banner. It hosts NOTHING: `gov-cicd` (deploy) and `gov-infra` (infrastructure) are independent clients
// invoked directly, not verbs of this one (adr-three-clients, PRJ-43).
import { main, runApp, runIde, runSetupCommand, runWork, runAgentInstall, runRulesPropose, runCheck, runPack, runSignal, runProject, runMainMenu, runFirstRunIfNeeded, readCliVersion, helpLines, isKnownCommand } from "./main.js";
import { confirmContextOrBail } from "./context-gate.js";
import { runEvidence } from "./evidence-run.js";
import { runSandbox } from "../sandbox/run.js";
import { licenceModuleLoader, runLicence } from "./licence-run.js";
import { runNpm } from "./npm-run.js";
import { helpRequest } from "./help-request.js";
import { helpJson, topicOf } from "./help-render.js";
import { advanceSetup, noteSetup } from "./setup-progress.js";
import { resumeLine } from "../setup/setup-state.js";

/** A concept page (gov help projects) is as valid an answer as a command page. */
const isTopic = (name: string): boolean => topicOf(name) !== undefined;
import { runContext } from "./run-context.js";
import { endRun, log, pruneLogs, runDir, startRun } from "../log.js";
import { flushPendingEvidence } from "../check-seam/evidence.js";
import { commandOf, logsRoot } from "../state-paths.js";
import { numberPref } from "../preferences.js";
import { loadPreferences } from "./preferences-io.js";

const argv = process.argv.slice(2);

async function dispatch(): Promise<number> {
  // Meta flags — no workspace/plugin/context needed (an adopter's first commands).
  if (argv[0] === "--version" || argv[0] === "-v") { process.stdout.write(`gov ${readCliVersion()}\n`); return 0; }
  // HELP NEVER ACTS (PRJ-121, 2026-09-22) — `gov help [<cmd>]`, and `--help`/`-h` ANYWHERE before a `--`.
  // Answered here, before first-run, the banner and resolution: help needs no workspace and runs nothing.
  // `gov merge -h` used to attempt a merge. An unknown command asked about is a usage error (exit 2).
  const help = helpRequest(argv);
  if (help) {
    if (help.json) { process.stdout.write(`${helpJson()}\n`); return 0; }
    const known = !help.command || isKnownCommand(help.command) || isTopic(help.command);
    const lines = helpLines(help.command, { ...(help.short ? { short: true } : {}), ...(help.all ? { all: true } : {}) });
    for (const l of lines) (known ? process.stdout : process.stderr).write(`${l}\n`);
    return known ? 0 : 2;
  }

  // `gov sandbox` — a separate practice world (spec 01). Before first run, the set-up breadcrumb and the context banner:
  // those read and write the REAL machine's ~/.gov, and the sandbox must not touch it.
  if (argv[0] === "sandbox") return runSandbox(argv);

  // `gov ide` — THE IDE CONTRACT (PRJ-121 F197, Policy Owner 2026-12-02). Before first run, the set-up breadcrumb and
  // the context banner, because each of those may print or ASK, and an IDE plugin has no terminal to answer in: its
  // stdout must carry one JSON object and nothing else. An org that is not set up is answered as JSON ("run `gov`"),
  // which is what first run would otherwise have interrupted to do.
  if (argv[0] === "ide") return runIde(argv);

  // FIRST RUN — before the banner, which would otherwise announce "no gov workspace resolved" and hand the
  // work back with two verbs to learn.
  //
  // Only with a TERMINAL. First run is a human act (Policy Owner, 2026-08-07), and gating it here rather
  // than letting it report "blocked" keeps a bare non-TTY machine behaving exactly as it does today: the
  // commands that genuinely need no workspace (`bump-version`, `doctor --home`, `validate`) still run, and
  // the ones that do need one still fail with their own message. `gov work` prints the blocked message on
  // its own path, so nothing is lost.
  //
  // `setup` and `org` are exempt: they are how you fix the registry by hand, and intercepting them would
  // make the manual path unreachable.
  //
  // The DIAGNOSTICS are exempt for a sharper reason (#186). `gov doctor` runs pre-resolve precisely so it
  // can report on a machine that has no workspace — that is its job, not an error condition. Intercepting
  // it meant a brand-new adopter, following the documented second step, was asked to paste a governance
  // repo clone URL before being told anything. They do not have one; that is what they were trying to
  // find out. A command whose whole purpose is to answer "what state am I in?" must never be replaced by
  // a question that presumes the answer.
  const NO_FIRST_RUN = new Set(["setup", "org", "doctor", "deps", "validate", "check", "evidence", "licence", "npm", "help", "--help", "-h", "--version", "-v"]);

  // THE SET-UP BREADCRUMB (#391), on EVERY run — including `doctor`, which is all install.ps1 and a terminal-less
  // install.sh ever run. That is how the installer hands gov web's one-time code over: in the environment, taken
  // into `~/.gov/setup-state.json` by whichever gov runs first. While the trail is unfinished it is re-detected
  // from the machine here; once settled this is one file read. Never prints the code, never fails the run.
  const firstRunHere = process.stdin.isTTY === true && !NO_FIRST_RUN.has(argv[0] ?? "");
  const setup = noteSetup(process.env, { create: firstRunHere });
  if (firstRunHere && setup.before.steps.length > 0) {
    const resume = resumeLine(setup.after);
    if (resume) process.stderr.write(`${resume}\n`);
  }
  let first: number | null = null;
  if (firstRunHere) first = await runFirstRunIfNeeded();
  // AND WHEN THE STEPS ARE DONE, TELL gov web — once. First-run already did this at its own milestone, before the
  // closing offer; here it covers a machine that was set up before the code arrived, and a re-run after a refusal.
  // Not for the diagnostics and the manual registry verbs: they report and repair, they do not send.
  if (!NO_FIRST_RUN.has(argv[0] ?? "")) {
    await advanceSetup({ print: (l) => process.stderr.write(`${l}\n`), clientVersion: readCliVersion(), create: firstRunHere });
  }
  if (first !== null) return first;   // null = already set up; anything else is this invocation's answer

  // context banner + prompt-on-context-change (bail = 0), then dispatch.
  if (!(await confirmContextOrBail(argv))) return 0;
  if (argv.length === 0 && process.stdin.isTTY) return runMainMenu();
  if (argv[0] === "setup") return runSetupCommand(argv);
  if (argv[0] === "work") return runWork(argv);
  if (argv[0] === "app") return runApp(argv);     // `setup` awaits GitHub's redirect to a loopback listener   // prompts + launches — see runWork
  // `agent install` ASKS and SPAWNS, so it belongs here for the same reason `work` does —
  // dispatch.ts says it plainly: "neither prompting nor spawning belongs in a pure router".
  // It also needs a reader of its own, and having exactly one owner is the whole of #213.
  if (argv[0] === "agent" && argv[1] === "install") return runAgentInstall(argv);
  // `rules propose` ASKS (the interview) and waits on a model; `check` may run the proposer on a pull request.
  // Both are asynchronous, which `main()` is not — routed here for the same reason `work` is.
  if (argv[0] === "rules" && argv[1] === "propose") return runRulesPropose(argv);
  if (argv[0] === "check") return runCheck(argv);
  // `evidence verify` is the FREE verifier (Q4): an auditor runs it with no workspace, so no first run above.
  if (argv[0] === "evidence") return runEvidence(argv);
  // `licence login` asks for a hidden key and `install` awaits the licence service — asynchronous, like `check`.
  if (argv[0] === "licence") return runLicence(argv, licenceModuleLoader({ govVersion: readCliVersion() }));
  // `npm install` awaits the licence service and npm — asynchronous, like `licence install`.
  if (argv[0] === "npm") return runNpm(argv);
  if (argv[0] === "pack") return runPack(argv);
  if (argv[0] === "signal") return runSignal(argv);
  if (argv[0] === "project") return runProject(argv);   // the ports are async (plan 03 L06)
  return main(argv);
}

/**
 * EVERY RUN LEAVES A FILE (PRJ-121, 2026-09-23) — started before dispatch, so a command that dies in its first
 * line still says what was asked; ended with the exit code, so a log answers "did it work?" without the screen.
 * The whole of it is best-effort: logging never changes what gov returns, and never takes it down.
 */
async function runCli(): Promise<number> {
  const ctx = runContext();
  try {
    startRun({ argv, command: commandOf(argv), project: ctx.project, workRoot: ctx.workRoot, login: ctx.login, version: readCliVersion() });
    // Retention runs here, once per invocation, where it costs one readdir and can never race a write: the
    // folders it removes are whole days, and this run's day is not one of them.
    if (ctx.workRoot && ctx.login) {
      // `logs.keepDays` is the person's (default 14). Read from the file gov already has open for them.
      pruneLogs(logsRoot(ctx.workRoot, ctx.login), new Date(), numberPref(loadPreferences().prefs, "logs.keepDays"));
    }
  } catch { /* a run with no log is still a run */ }

  try {
    const code = await dispatch();
    // EVIDENCE (spec 02 §5): what the command recorded goes to the paid module if it runs, else is dropped. A quiet
    // line at most, on stderr; never changes the exit code.
    for (const line of await flushPendingEvidence()) process.stderr.write(`${line}\n`);
    endRun(code);
    return code;
  } catch (e) {
    // The stack goes to the LOG as well as the screen: a stack in a scrollback is gone by the time it is asked
    // about, and this is the case where the run's own file is most worth naming.
    try { logFatal(e); } catch { /* … */ }
    process.stderr.write(`${(e as Error)?.stack ?? e}\n`);
    const where = runDir();
    if (where) process.stderr.write(`  details: ${where}\n`);
    endRun(1);
    return 1;
  }
}

function logFatal(e: unknown): void {
  const err = e as Error | undefined;
  log("error", "unhandled failure", "gov-work:cli:bin", "runCli", { message: err?.message ?? String(e), stack: err?.stack });
}

// EXIT BY EXIT CODE, NOT `process.exit` (PRJ-121, 2026-09-23). `process.exit` kills the process where it
// stands, and the log transport's last write goes with it: the first run under this logger left a folder with
// the bookkeeping file and no log. Setting `exitCode` lets Node finish the flush and leave with the same code.
// A hung handle would show up as a command that does not return, which the journey tier would catch at once.
runCli().then((code) => { process.exitCode = code; });
