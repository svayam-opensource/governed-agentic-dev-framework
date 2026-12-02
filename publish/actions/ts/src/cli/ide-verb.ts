// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov ide` — the contract an IDE plugin speaks to gov through (PRJ-121 F197; Policy Owner, 2026-12-02).
 *
 * THE PLUGIN HOLDS NO RULES. VS Code, Cursor, Windsurf, the JetBrains IDEs and Eclipse will each get a gov
 * plugin, and three codebases that each decided who may start a project, or how one is set up, would drift
 * apart on policy within a release. So every plugin is a thin shell over this verb: it asks gov what to show and
 * tells gov what to do, and one fix here fixes every IDE. That is why nothing below decides anything new —
 * `status` is `gov doctor`'s facts, `projects` is the `gov work` picker's data, `open` IS `gov work --project …
 * --no-launch`, and `agents` is `gov agent`'s report. This file only turns their answers into JSON.
 *
 * THE SHAPE, for every call (approved 2026-12-02, point 1):
 *
 *   · stdout carries exactly ONE JSON object, always with `"contract": 1`, and nothing else — a plugin parses it,
 *     and one stray progress line would break every IDE at once. Progress and human text go to stderr.
 *   · never a prompt. A plugin has no terminal to answer in; a question would hang the IDE.
 *   · errors are JSON too: `{ "contract": 1, "ok": false, "error": { code, message, fix? } }`.
 *   · exit codes are `gov work`'s: 0 done, 1 failed, 2 usage.
 *
 * `contract` is a version, so an older plugin can tell a newer gov apart (and the reverse). Raise it only when a
 * field a plugin relies on changes meaning or disappears; adding a field is not a new contract.
 *
 * STARTING A PROJECT NEEDS CONSENT (approved 2026-12-02, point 2). Starting is visible to the whole org — branches,
 * the anchor issue, an assignment — so `open` on a project nobody started refuses without `--seed`, with an error
 * the plugin turns into the same consent `gov work` asks for. It passes `--seed` only after a yes. gov never
 * seeds silently, and this file cannot: the refusal is `gov work`'s own, reported through `onOutcome`.
 */
import path from "node:path";
import type { DoctorReport } from "../maintain/doctor.js";
import { renderCommand, type FixPlan } from "../maintain/fix-env.js";
import type { ApprovedAgent } from "../config/approved-agents.js";
import { AGENT_CATALOG, approvedAgents, harnessFileFor } from "./agent-catalog.js";
import { agentReport, type AgentReportFacts } from "./agent-verb.js";
import { chooseAgent } from "./agent-choice.js";
import { readLastAgent, writeLastAgent } from "./last-agent.js";
import {
  agentKindFromFlag, candidateProjects, NOT_STARTED, runWorkFlow, seedConsent, unauthorizedAgentLines,
  type SeedConsent, type WorkFlowDeps, type WorkOutcome,
} from "./work-flow.js";

/** The contract version every answer carries. See the header for when it changes. */
export const IDE_CONTRACT = 1;

export interface IdeError {
  /** Stable, kebab-case — what a plugin branches on. The message is for the person. */
  readonly code: string;
  readonly message: string;
  /** The exact terminal command that fixes it, when there is one. */
  readonly fix?: string;
  /** needs-seed only: the consent to show the person, worded once in gov (`seedConsent`). Added in contract 1. */
  readonly consent?: SeedConsent;
}

/** One call's answer: the exit code and the JSON body (without `contract` and `ok`, which `ideJson` adds). */
export interface IdeResult {
  readonly exit: 0 | 1 | 2;
  readonly body: Readonly<Record<string, unknown>>;
}

export const ideOk = (body: Readonly<Record<string, unknown>>): IdeResult => ({ exit: 0, body: { ok: true, ...body } });
export const ideFail = (exit: 1 | 2, error: IdeError, extra: Readonly<Record<string, unknown>> = {}): IdeResult =>
  ({ exit, body: { ok: false, error, ...extra } });

/** The single line stdout carries. `contract` first, so a person reading it sees the version before anything else. */
export function ideJson(r: IdeResult): string {
  return JSON.stringify({ contract: IDE_CONTRACT, ...r.body });
}

// ── arguments ────────────────────────────────────────────────────────────────────────────────────────────────

export type IdeCall =
  | { readonly call: "status" }
  | { readonly call: "projects"; readonly checkAccess: boolean }
  | { readonly call: "open"; readonly project: string; readonly seed: boolean; readonly agent?: string }
  | { readonly call: "agents" };

export const IDE_USAGE = "gov ide status | projects [--check-access] | open <project-id> [--seed] [--agent=<id>] | agents";

/**
 * `argv` WITHOUT the leading `ide`. A usage error is still JSON (exit 2): the plugin parses every answer the same
 * way, and a bare usage line on stderr would reach it as "gov printed nothing".
 */
export function parseIdeArgs(argv: readonly string[]): IdeCall | IdeResult {
  const flags: string[] = [];
  const positionals: string[] = [];
  let agentValue: string | undefined;
  let agentFlag = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    // `--agent <id>` as two words, as `gov work` accepts it: the id is the flag's, not a positional.
    if (a === "--agent") {
      agentFlag = true;
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { agentValue = next; i++; }
      continue;
    }
    if (a.startsWith("--agent=")) { agentFlag = true; agentValue = a.slice("--agent=".length) || undefined; continue; }
    (a.startsWith("--") ? flags : positionals).push(a);
  }
  const usage = (message: string): IdeResult => ideFail(2, { code: "usage", message, fix: IDE_USAGE });
  const known = (allowed: readonly string[]): string | null =>
    flags.find((f) => !allowed.some((a) => f === a || f.startsWith(`${a}=`))) ?? null;

  const [sub, ...rest] = positionals;
  switch (sub) {
    case "status":
    case "agents": {
      const bad = agentFlag ? "--agent" : known([]);
      if (bad || rest.length) return usage(`gov ide ${sub} takes no arguments${bad ? ` (got ${bad})` : ""}.`);
      return { call: sub };
    }
    case "projects": {
      const bad = agentFlag ? "--agent" : known(["--check-access"]);
      if (bad || rest.length) return usage(`gov ide projects takes only --check-access${bad ? ` (got ${bad})` : ""}.`);
      return { call: "projects", checkAccess: flags.includes("--check-access") };
    }
    case "open": {
      const bad = known(["--seed"]);
      if (bad) return usage(`gov ide open does not take ${bad}.`);
      if (rest.length !== 1) return usage("gov ide open needs exactly one project id, e.g. PRJ-43-billing.");
      if (agentFlag && !agentValue) return usage("--agent needs an agent id (gov ide agents lists them).");
      return { call: "open", project: rest[0]!, seed: flags.includes("--seed"), ...(agentValue ? { agent: agentValue } : {}) };
    }
    case undefined:
      return usage("gov ide needs a call: status, projects, open or agents.");
    default:
      return usage(`gov ide has no call '${sub}'.`);
  }
}

// ── status ───────────────────────────────────────────────────────────────────────────────────────────────────

/** What `status` reports — every fact gathered by `gov doctor`'s own probes (main.ts `probeMachine`). */
export interface IdeStatusFacts {
  readonly govVersion: string;
  /** The GitHub login `gh` is signed in as, or null. */
  readonly login: string | null;
  /** The resolved organization, or null when none is set up on this machine. */
  readonly org: { readonly name: string | null; readonly githubOrg: string; readonly workspace: string } | null;
  /** `gov doctor`'s report over the same facts — its non-ok rows are passed on as `checks`. */
  readonly report: DoctorReport;
  /** `gov doctor --fix`'s plan — the commands that fix the machine. */
  readonly plan: FixPlan;
}

/**
 * `gov ide status` — who gov thinks you are, which org, and what is missing, each with its command.
 *
 * THE COMMANDS ARE `gov doctor --fix`'s, not a second list (2026-12-02: "reuse gov doctor's checks"). A plugin
 * shows them; it never runs them, because a sign-in or a `sudo` install belongs in a terminal the person watches
 * (F197 design, "the plugin never handles a credential").
 *
 * AN ORG NOT SET UP IS ONE STEP, AND ITS COMMAND IS `gov` (approved 2026-12-02, point 3). Adopting or joining an
 * org asks questions only a person at a terminal can answer, so v1 plugins do not try.
 *
 * Exit 0 even when steps are missing: the CALL worked, and "not ready" is the answer, in `ready: false`.
 */
export function ideStatus(f: IdeStatusFacts): IdeResult {
  const missing: { id: string; what: string; command: string | null; why?: string }[] = [
    ...f.plan.steps.map((s) => ({ id: s.fixes, what: s.what, command: renderCommand(s), why: s.why })),
    ...f.plan.manual.map((m) => ({ id: "manual", what: m, command: null })),
  ];
  if (!f.org) {
    missing.push({ id: "org", what: "Set up your organization on this machine (adopt it, or join it)", command: "gov",
      why: "Adopting or joining asks questions only you can answer, so it happens in a terminal, not in the IDE." });
  }
  return ideOk({
    gov: { version: f.govVersion },
    user: f.login ? { login: f.login } : null,
    org: f.org,
    ready: missing.length === 0 && f.report.ok,
    missing,
    checks: f.report.diagnostics.filter((d) => d.status !== "ok").map((d) => ({ name: d.name, status: d.status, detail: d.detail })),
  });
}

// ── projects ─────────────────────────────────────────────────────────────────────────────────────────────────

export type IdeAccess = "assigned" | "write" | "none" | "unchecked";

/**
 * `gov ide projects` — the open boards, from the SAME source as the `gov work` picker (`candidateProjects`).
 *
 * ACCESS COSTS ONE CALL PER BOARD, so it is not paid by default (the picker's design §3.3, which this keeps).
 * Being ASSIGNED on a started project's anchor IS the access (design §3.2), and that answer is free. Every other
 * board says `unchecked` unless the plugin asks for `--check-access`; `open` always checks the board it opens,
 * through `gov work`'s own write gate, so `unchecked` never lets anything through.
 */
export function ideProjects(deps: WorkFlowDeps, opts: { readonly checkAccess: boolean }): IdeResult {
  const all = candidateProjects(deps);
  const failure = deps.projects.lastFailure?.() ?? null;
  if (failure && all.length === 0) {
    return ideFail(1, { code: "github-unreachable", message: `GitHub did not answer: ${failure}`, fix: "gh api user" });
  }
  const projects = all.map((c) => {
    const dir = path.join(deps.config.agentWorkRoot, c.projectId);
    const cloned = deps.fs.pathExists(path.join(dir, deps.config.workspaceRepo, ".git"));
    const access: IdeAccess = c.mine ? "assigned" : opts.checkAccess ? (deps.canWriteBoard(c.boardNumber) ? "write" : "none") : "unchecked";
    return {
      id: c.projectId, boardNumber: c.boardNumber, title: c.title, url: c.url,
      started: c.status !== NOT_STARTED, status: c.status,
      cloned, projectDir: cloned ? dir : null,
      access,
    };
  });
  return ideOk({ org: deps.config.githubOrg, projects });
}

// ── agents ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `gov ide agents` — `gov agent list`'s report, with each agent's variants spelled out for an IDE: the extension
 * id a plugin installs or opens, the hosts that can carry it, and the CLI it would run in a terminal instead.
 */
export function ideAgents(f: AgentReportFacts): IdeResult {
  const r = agentReport(f);
  const source = r.structureOnly ? "structure-only" : r.usingDefaults ? "framework-default" : "org";
  return ideOk({
    source,
    default: r.rows.find((row) => row.isDefault)?.agent.id ?? null,
    agents: r.rows.map((row) => ({
      id: row.agent.id,
      tool: row.agent.tool,
      ...(row.agent.vendor ? { vendor: row.agent.vendor } : {}),
      default: row.isDefault,
      runnable: row.runnable.length > 0,
      harnessFile: harnessFileFor(row.agent.id),
      variants: row.variants.map((v) => ({
        kind: v.variant.kind,
        label: v.variant.label,
        ...(v.variant.cmd ? { cmd: v.variant.cmd } : {}),
        ...(v.variant.extensionId ? { extensionId: v.variant.extensionId } : {}),
        ...(v.variant.hosts ? { hosts: v.variant.hosts } : {}),
        ...(v.variant.login ? { login: v.variant.login.join(" ") } : {}),
        installed: v.installed,
        host: v.host,
      })),
    })),
    unknown: r.unknownIds,
  });
}

// ── open ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface IdeOpenExtras {
  /**
   * The check `gov work` runs before it launches an agent — is the agent's instructions file in the project, and
   * not empty (root-protocol.ts `verifyAgentContext`). An IDE opens the agent itself, so gov runs that check here,
   * where it still can, rather than hand over a project whose agent would start ungoverned.
   */
  readonly verifyHarness?: (projectDir: string, harnessRel: string) => { readonly ok: boolean; readonly at: string; readonly why?: string };
}

/**
 * A project id as an exact `--project` pattern: `PRJ-43` names PRJ-43-billing, and never PRJ-431-…, which a bare
 * regex would also match — and an IDE that clicked one project must not be handed another.
 */
export function exactProjectPattern(id: string): string {
  return `^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(-|$)`;
}

/**
 * `gov ide open <project> [--seed] [--agent=<id>]` — `gov work --project <id> --no-launch`, answered as JSON.
 *
 * THE AGENT IS CHECKED FIRST, before anything is cloned or seeded: an agent the org has not authorized
 * (GOV-FRM-461) would make the whole set-up a wasted, org-visible act. Then the work flow runs non-interactive,
 * and its own outcome — not a re-derivation — becomes the answer.
 */
export async function ideOpen(
  deps: WorkFlowDeps,
  opts: { readonly project: string; readonly seed: boolean; readonly agent?: string },
  extras: IdeOpenExtras = {},
): Promise<IdeResult> {
  const authorized: readonly ApprovedAgent[] | null = deps.approvedAgents?.() ?? null;
  const structureOnly = authorized !== null && authorized.length === 0;
  let named: string | null = null;
  if (opts.agent) {
    const kind = agentKindFromFlag(opts.agent);
    if (!kind) return ideFail(2, { code: "unknown-agent", message: `'${opts.agent}' is not an agent gov knows.`, fix: "gov ide agents" });
    // Structure-only: nothing agent-shaped happens, so naming an agent is refused, as `gov work --agent` is.
    const refusal = structureOnly && kind !== "shell"
      ? ["  Your organization runs no AI agents (authorized_agents: none in policies/governance.yaml)."]
      : unauthorizedAgentLines(kind, authorized);
    if (refusal) {
      return ideFail(2, { code: "agent-not-authorized", message: refusal.map((l) => l.trim()).join(" "), fix: `gov agent approve ${kind === "cursor-gui" ? "cursor" : kind}` });
    }
    named = kind;
  }

  let outcome: WorkOutcome | null = null;
  const code = await runWorkFlow(deps, {
    projectPattern: exactProjectPattern(opts.project),
    seedOk: opts.seed,
    noLaunch: true,
    interactive: false,
    onOutcome: (o) => { outcome = o; },
  });
  const o = outcome as WorkOutcome | null;
  if (!o) {
    return ideFail(code === 2 ? 2 : 1, { code: "failed", message: `gov work stopped (exit ${code}) without saying why — its lines are on stderr.` });
  }
  if (o.kind !== "ready") return outcomeError(o, opts.project);

  // WHICH AGENT: the one named, else what `gov work` would open with nobody to ask — last used on this project,
  // else the org default. Installed or not: an IDE may run an agent's extension rather than its CLI, and which
  // variant is the plugin's to pick from `gov ide agents`. null = no default to take; the plugin asks the person.
  let agentId: string | null = named;
  let source: string = named ? "named" : "none";
  if (!named && !structureOnly) {
    const ids = approvedAgents(authorized ? authorized.map((a) => a.id) : null).ids;
    const last = o.setUp === "seeded" ? null : readLastAgent(deps.fs, deps.config.agentWorkRoot, deps.me, o.projectId);
    const choice = chooseAgent(authorized, last, ids);
    agentId = choice.id;
    source = choice.source;
  }
  if (agentId && agentId !== "shell") {
    const gate = harnessFileFor(agentId === "cursor-gui" ? "cursor" : agentId);
    if (gate && extras.verifyHarness) {
      const v = extras.verifyHarness(o.projectDir, gate);
      if (!v.ok) {
        return ideFail(1, {
          code: "harness-missing",
          message: `The project is set up, but ${agentId}'s instructions are not in it (${v.at}: ${v.why ?? "missing"}), so nothing would govern its session.`,
          fix: "gov upgrade",
        });
      }
    }
    // Remembered as `gov work` remembers a launch, so Enter in the terminal and the IDE's default agree next time.
    writeLastAgent(deps.fs, deps.config.agentWorkRoot, deps.me, o.projectId, agentId);
  }
  const tool = agentId ? (AGENT_CATALOG.find((a) => a.id === (agentId === "cursor-gui" ? "cursor" : agentId))?.tool ?? agentId) : null;
  return ideOk({
    project: o.projectId,
    projectDir: o.projectDir,
    setUp: o.setUp,
    agent: agentId ? { id: agentId, tool, source } : null,
    kickoffPrompt: o.kickoffPrompt,
  });
}

/** A work-flow ending that is not "ready", as the JSON error a plugin branches on. Exit codes are `gov work`'s. */
function outcomeError(o: Exclude<WorkOutcome, { kind: "ready" }>, asked: string): IdeResult {
  switch (o.kind) {
    case "needs-seed":
      // The consent a plugin must show, said the way `gov work` says it (approved 2026-12-02, point 2).
      return ideFail(1, {
        code: "needs-seed",
        message: `'${o.projectId}' has not been started by anyone yet. Starting it is visible to your whole organization: it creates branches and an anchor issue, and assigns you. Ask first, and pass --seed only after a yes.`,
        fix: `gov ide open ${o.projectId} --seed`,
        consent: seedConsent(o.projectId),
      }, { project: o.projectId });
    case "seed-blocked":
      return ideFail(1, { code: "seed-blocked", message: o.lines.map((l) => l.trim()).filter(Boolean).join(" "), fix: "gov upgrade" }, { project: o.projectId });
    case "no-access":
      return ideFail(1, { code: "no-access", message: `You do not have write access to ${o.projectId}'s GitHub Project board. Ask an owner to grant it.`, fix: "gov manage assign" }, { project: o.projectId });
    case "no-match":
      return ideFail(1, { code: "no-such-project", message: `No open project matches '${asked}'.`, fix: "gov ide projects" }, { available: o.available.slice(0, 20) });
    case "ambiguous":
      return ideFail(2, { code: "ambiguous-project", message: `'${asked}' matches ${o.matches.length} projects. Name one by its full id.` }, { matches: o.matches });
    case "branch-unknown":
      return ideFail(1, { code: "branch-unknown", message: `gov could not ask the governance repo whether ${o.projectId} has been started (offline, or no access?).`, fix: "gh api user" }, { project: o.projectId });
    case "github-unreachable":
      return ideFail(1, { code: "github-unreachable", message: `GitHub did not answer: ${o.failure}`, fix: "gh api user" });
    case "setup-failed":
      return ideFail(1, { code: `${o.step}-failed`, message: `gov ${o.step} failed (exit ${o.code}) for ${o.projectId} — its lines are on stderr.`, fix: `gov work --project ${o.projectId} --no-launch` }, { project: o.projectId });
  }
}
