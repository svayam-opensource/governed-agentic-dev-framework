// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov work <issue-ref>[,…]` — start work from issues (gadf#479). The PLAN, pure: given what the tracker says
 * about each issue, decide whether to route into the project that already holds them, create a new project for
 * them, or stop. Nothing here reads or writes the tracker; the executor does, after the person confirms the plan.
 *
 * TRACKER-NEUTRAL (decision D1·8): items are opaque {@link ItemRef}s, references are read by the tracker
 * (`WorkTrackerPort.parseItemRef`), and the code repositories an item concerns come from `codeReposOf`. Nothing in
 * this file knows what a GitHub — or Jira, or ServiceNow — reference looks like.
 *
 *   issues ─► every issue open? ──no──► stop (closed issues cannot start a task)
 *               │yes
 *               ▼
 *     governed boards holding them (open only)
 *       ├─ exactly one board X, and every issue is on it ─► route into X   (no write access to X → stop, name X)
 *       ├─ none                                           ─► create a new project
 *       └─ mixed                                          ─► create a new project, MOVING each issue off the
 *                                                            boards it is on (no write access to one → stop,
 *                                                            nothing created) — one issue, one board (Q1 → a)
 *
 * Decisions: PRJ-143 knowledge/decisions.md D1 (owner interview, 2026-12-28).
 */
import type { ItemRef, ParsedItemRef, ProjectRef } from "../ports/work-tracker.js";
import type { RepoRef } from "../ports/vcs.js";
import { slugify } from "../lifecycle/identity.js";

/** What the tracker says about one issue. */
export interface IssueFacts {
  readonly ref: ItemRef;
  /** How the tracker shows it (`api#12`, `PAY-123`) — names the derived project. */
  readonly short: string;
  readonly title: string;
  readonly state: "open" | "closed";
  /** The OPEN governed boards (projects) the issue is an item of. A closed board is history, not a home. */
  readonly boards: readonly ProjectRef[];
  /** The code repositories work on it happens in (`codeReposOf`). */
  readonly repos: readonly RepoRef[];
}

export interface BoardMove { readonly issue: ItemRef; readonly from: ProjectRef }

export type StartPlan =
  | { readonly kind: "route"; readonly board: ProjectRef; readonly issues: readonly ItemRef[] }
  | {
    readonly kind: "create";
    readonly name: string;
    /** De-duplicated, in first-seen order — the repositories the new project links. */
    readonly repos: readonly RepoRef[];
    readonly issues: readonly ItemRef[];
    /** Issues leaving another board for the new one. Empty when no issue was on a board. */
    readonly moves: readonly BoardMove[];
  }
  | { readonly kind: "stop"; readonly reason: StopReason; readonly lines: readonly string[]; readonly boards: readonly ProjectRef[] };

export type StopReason = "no-issues" | "closed-issues" | "not-authorized";

export interface PlanOptions {
  /** Whether the invoker may write this board — the authorization gate (GOV-FRM-114). */
  readonly canWrite: (board: ProjectRef) => boolean;
  /** `--name`, or what the person typed at the confirmation. Absent: derived from the first issue. */
  readonly name?: string;
}

/** Reads one reference in the tracker's own forms — `WorkTrackerPort.parseItemRef`. */
export type ItemRefParser = (text: string, defaultOwner: string) => ParsedItemRef | null;

const bkey = (b: ProjectRef): string => `${b.owner.toLowerCase()}#${b.number}`;
const ikey = (i: ItemRef): string => i.url.toLowerCase();
const rkey = (r: RepoRef): string => `${r.owner}/${r.name}`.toLowerCase();
const board = (b: ProjectRef): string => `${b.owner}#${b.number}`;

/** True when `text` names issues rather than a project — how `gov work <arg>` tells the two apart. */
export function looksLikeIssueRefs(text: string, parse: ItemRefParser, defaultOwner: string): boolean {
  const first = text.split(",")[0]?.trim() ?? "";
  return first !== "" && parse(first, defaultOwner) !== null;
}

/** A comma-separated list of references, de-duplicated in order. `bad` lists what did not parse. */
export function parseIssueList(text: string, parse: ItemRefParser, defaultOwner: string): { refs: ParsedItemRef[]; bad: string[] } {
  const refs: ParsedItemRef[] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const r = parse(raw, defaultOwner);
    if (!r) { bad.push(raw); continue; }
    if (seen.has(ikey(r.ref))) continue;
    seen.add(ikey(r.ref));
    refs.push(r);
  }
  return { refs, bad };
}

/** The longest a derived name may be: it becomes `PRJ-<n>-<slug>`, a branch name and a folder. */
export const MAX_DERIVED_NAME = 48;

/** `<short-ref>-<title-slug>` (`api-12-fix-login`, `pay-123-fix-login`), cut at a word boundary. */
export function deriveProjectName(first: { readonly short: string; readonly title: string }): string {
  let name = slugify(first.short);
  for (const w of slugify(first.title).split("-").filter(Boolean)) {
    if (name.length + 1 + w.length > MAX_DERIVED_NAME) break;
    name += name ? `-${w}` : w;
  }
  return name;
}

/** Decide what `gov work <issues>` does. Pure. */
export function planStart(facts: readonly IssueFacts[], opts: PlanOptions): StartPlan {
  const seen = new Set<string>();
  const issues = facts.filter((f) => (seen.has(ikey(f.ref)) ? false : (seen.add(ikey(f.ref)), true)));
  if (issues.length === 0) {
    return { kind: "stop", reason: "no-issues", boards: [], lines: ["No issues to start work on — name at least one."] };
  }

  const closed = issues.filter((f) => f.state === "closed");
  if (closed.length) {
    return {
      kind: "stop", reason: "closed-issues", boards: [],
      lines: ["These issues are closed — a task starts only on open issues. Reopen them or leave them out:",
        ...closed.map((f) => `  ✗ ${f.short} — ${f.title}  (${f.ref.url})`)],
    };
  }

  const union = new Map<string, ProjectRef>();
  for (const f of issues) for (const b of f.boards) union.set(bkey(b), b);
  const refs = issues.map((f) => f.ref);

  // Route: one board, holding every issue.
  if (union.size === 1) {
    const only = [...union.values()][0]!;
    if (issues.every((f) => f.boards.some((b) => bkey(b) === bkey(only)))) {
      if (!opts.canWrite(only)) {
        return {
          kind: "stop", reason: "not-authorized", boards: [only],
          lines: [`These issues belong to the project on board ${board(only)}, and you cannot write to that board (GOV-FRM-114).`,
            "  Ask one of its owners to add you (gov manage assign <you>), then run this again. Nothing was created."],
        };
      }
      return { kind: "route", board: only, issues: refs };
    }
  }

  // Create — moving every issue off the boards it is on. Check the whole move before anything exists.
  const moves: BoardMove[] = issues.flatMap((f) => f.boards.map((from) => ({ issue: f.ref, from })));
  const denied = [...union.values()].filter((b) => !opts.canWrite(b));
  if (denied.length) {
    const shortOf = new Map(issues.map((f) => [ikey(f.ref), f.short]));
    return {
      kind: "stop", reason: "not-authorized", boards: denied,
      lines: ["A new project would take these issues off boards you cannot write to (GOV-FRM-114):",
        ...denied.map((b) => `  ✗ board ${board(b)}: ${moves.filter((m) => bkey(m.from) === bkey(b)).map((m) => shortOf.get(ikey(m.issue))).join(", ")}`),
        "  Ask those boards' owners to add you, or leave those issues out. Nothing was created."],
    };
  }

  const repos: RepoRef[] = [];
  for (const r of issues.flatMap((f) => f.repos)) if (!repos.some((x) => rkey(x) === rkey(r))) repos.push(r);
  const name = opts.name?.trim() || deriveProjectName(issues[0]!);
  return { kind: "create", name, repos, issues: refs, moves };
}

/** What a person sees before anything is written. `short` shows each issue the way its tracker does. */
export function describePlan(plan: StartPlan, short: (i: ItemRef) => string = (i) => i.url): string[] {
  if (plan.kind === "stop") return [...plan.lines];
  if (plan.kind === "route") {
    return [`These issues are on board ${board(plan.board)} — starting a task in that project:`, ...plan.issues.map((i) => `  · ${short(i)}  ${i.url}`)];
  }
  const pad = "\n           ";
  return [
    `No open project holds all of these issues. gov will create one:`,
    `  Project: ${plan.name}   (its id is issued by gov seed; change the name with --name)`,
    `  Repos:   ${plan.repos.map((r) => `${r.owner}/${r.name}`).join(", ") || "(none — the governance repo only)"}`,
    `  Issues:  ${plan.issues.map((i) => `${short(i)}  ${i.url}`).join(pad)}`,
    ...(plan.moves.length ? [`  Moves:   ${plan.moves.map((m) => `${short(m.issue)} off board ${board(m.from)}`).join(pad)}`] : []),
    `  Then:    seed it, start a task branch for these issues, and open your agent.`,
  ];
}

/**
 * The label on the anchor of a project gov created for issues (gadf#479 slice 4). It is how `gov merge` knows to
 * offer the close once the last of them is done — an ordinary project is closed when its owners say, never prompted.
 */
export const STARTED_FROM_ISSUES_LABEL = "from-issues";

// ── Naming a group by other means (gadf#479 slice 3) ───────────────────────────────────────────────────────────

/**
 * The most issues one start takes. A query, a parent or the picker may turn up more; gov then asks the person to
 * narrow it rather than open a project of 200 issues by accident. A task this size is already a smell.
 */
export const MAX_GROUP = 30;

/**
 * A picker answer: `all`, or 1-based numbers and ranges (`1,3-5`, spaces allowed). Null when it names nothing, or
 * anything outside 1..count. Returns the indexes (0-based), de-duplicated, in the order the list showed them.
 */
export function parsePickSelection(text: string, count: number): number[] | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (t === "all" || t === "a" || t === "*") return count > 0 ? [...Array(count).keys()] : null;
  const picked = new Set<number>();
  for (const part of t.split(/[\s,]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (a < 1 || b < a || b > count) return null;
    for (let i = a; i <= b; i++) picked.add(i - 1);
  }
  return picked.size ? [...picked].sort((x, y) => x - y) : null;
}
