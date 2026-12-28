// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov work <issue-ref>[,…]` — the EXECUTOR (gadf#479, slice 2). The plan is `project/start-from-issues.ts`;
 * this reads the facts it needs through the ports, asks the person to confirm a new project, and then does it by
 * reusing what exists — never a second copy of seed, task or the work flow:
 *
 *   read facts (item, projectsOf → governed only, codeReposOf) ─► planStart
 *     stop   ─► print why (with the boards' owners), exit 1, nothing written
 *     route  ─► open X (no launch) ─► gov task <issues> ─► open X (launch)
 *     create ─► confirm (or --yes) ─► gov project (anchor + the issues on the board) ─► moves off old boards
 *               ─► board lists its anchor ─► open (seed, no launch) ─► gov task <issues> ─► open (launch)
 *
 * Pure over injected deps — the tracker port, and the CLI's own work flow / task as functions — so it is tested
 * with the memory ports. Decisions: PRJ-143 knowledge/decisions.md D1.
 */
import type { ItemRef, ProjectRef, WorkTrackerPort } from "../ports/work-tracker.js";
import type { RepoRef } from "../ports/vcs.js";
import type { ProjectOutcome, ProjectRequest } from "../project/create.js";
import { describePlan, parseIssueList, planStart, type IssueFacts, type StartPlan } from "../project/start-from-issues.js";

export interface StartFromIssuesDeps {
  readonly tracker: WorkTrackerPort;
  /** The org whose boards are projects (org-config `github_org`). Other owners' boards are never governed. */
  readonly org: string;
  /** A governed board's owners (its anchor's assignees), or null when the board is not a gov project. */
  readonly governedOwners: (board: ProjectRef) => readonly string[] | null;
  /** May the invoker write this board (GOV-FRM-114)? */
  readonly canWriteBoard: (boardNumber: number) => boolean;
  /** `gov project` — board, anchor and the issues on it. */
  readonly createProject: (req: ProjectRequest) => Promise<ProjectOutcome>;
  /** Does the new board list its anchor yet (GitHub's index lags)? */
  readonly boardReady: (outcome: Extract<ProjectOutcome, { ok: true }>) => Promise<boolean>;
  /**
   * The work flow on the project of board `boardNumber`: set it up here (seed when `seed`, else join if needed) and,
   * with `launch`, open the agent. Returns the exit code and, once set up, the project folder.
   */
  readonly openProject: (o: { readonly boardNumber: number; readonly seed: boolean; readonly launch: boolean }) => Promise<{ readonly code: number; readonly projectDir?: string }>;
  /** `gov task <urls>` inside that project folder. */
  readonly runTask: (projectDir: string, issueUrls: readonly string[]) => Promise<number>;
  readonly print: (line: string) => void;
  readonly prompt: (question: string) => Promise<string>;
}

export interface StartFromIssuesOpts {
  /** The comma-separated references as typed. */
  readonly refs: string;
  /** `--name` — the new project's name. */
  readonly name?: string;
  /** `--yes` — the confirmation, for a script. */
  readonly yes?: boolean;
  /** `--no-launch` — set up and start the task, open no agent. */
  readonly noLaunch?: boolean;
  /** false without a TTY: an unconfirmed create then fails, naming `--yes`. */
  readonly interactive: boolean;
}

const board = (b: ProjectRef): string => `${b.owner}#${b.number}`;

/** Read every fact the plan needs. Null (with lines printed) when the tracker could not answer. */
export async function gatherFacts(d: StartFromIssuesDeps, refs: readonly { ref: ItemRef; short: string }[]): Promise<IssueFacts[] | null> {
  const t = d.tracker;
  if (!t.projectsOf || !t.codeReposOf) {
    d.print("This work tracker cannot say which projects an issue is on, so gov cannot start work from issues here.");
    d.print("  Open the project instead: gov work <project-id>");
    return null;
  }
  const facts: IssueFacts[] = [];
  const problems: string[] = [];
  for (const r of refs) {
    const [item, on, repos] = await Promise.all([t.item(r.ref), t.projectsOf(r.ref), t.codeReposOf(r.ref)]);
    if (!item.ok) { problems.push(`  ✗ ${r.short}: ${item.reason}`); continue; }
    if (!on.ok) { problems.push(`  ✗ ${r.short}: ${on.reason}`); continue; }
    if (!repos.ok) { problems.push(`  ✗ ${r.short}: ${repos.reason}`); continue; }
    // Only governed boards count (D1·9): the org's own, with an anchor. A tracking board that auto-adds issues is
    // neither a home to route into nor one to move off.
    const boards = on.value.filter((b) => b.owner.toLowerCase() === d.org.toLowerCase() && d.governedOwners(b) !== null);
    facts.push({ ref: r.ref, short: r.short, title: item.value.title, state: item.value.state, boards, repos: repos.value });
  }
  if (problems.length) {
    d.print("gov could not read these issues — nothing was created:");
    for (const p of problems) d.print(p);
    return null;
  }
  return facts;
}

/** Run `gov work <issue-ref>[,…]`. Returns the exit code. */
export async function startFromIssues(d: StartFromIssuesDeps, o: StartFromIssuesOpts): Promise<number> {
  if (!d.tracker.parseItemRef) {
    d.print("This work tracker does not read issue references, so gov cannot start work from issues here.");
    return 1;
  }
  const parse = d.tracker.parseItemRef.bind(d.tracker);
  const { refs, bad } = parseIssueList(o.refs, parse, d.org);
  if (bad.length || refs.length === 0) {
    d.print(`Not issue references: ${bad.join(", ") || "(none given)"}`);
    d.print("  Name issues as a URL, owner/repo#n or repo#n, comma-separated — e.g. gov work api#12,api#13");
    return 2;
  }
  const shortOf = new Map(refs.map((r) => [r.ref.url, r.short]));
  const short = (i: ItemRef): string => shortOf.get(i.url) ?? i.url;

  const facts = await gatherFacts(d, refs);
  if (!facts) return 1;

  const canWrite = (b: ProjectRef): boolean => b.owner.toLowerCase() === d.org.toLowerCase() && d.canWriteBoard(b.number);
  let plan: StartPlan = planStart(facts, { canWrite, ...(o.name ? { name: o.name } : {}) });

  if (plan.kind === "stop") {
    for (const l of plan.lines) d.print(l);
    for (const b of plan.boards) {
      const owners = d.governedOwners(b) ?? [];
      d.print(`  owners of ${board(b)}: ${owners.length ? owners.map((x) => `@${x}`).join(", ") : "(none recorded on its anchor)"}`);
    }
    return 1;
  }

  const issueUrls = plan.issues.map((i) => i.url);

  if (plan.kind === "route") {
    for (const l of describePlan(plan, short)) d.print(l);
    return finish(d, plan.board.number, false, issueUrls, o);
  }

  // create — confirm first: a board, an anchor and moves are org-visible.
  for (;;) {
    d.print("");
    for (const l of describePlan(plan, short)) d.print(l);
    if (o.yes) break;
    if (!o.interactive) {
      d.print("");
      d.print("  Nothing was created. Without a terminal to confirm in, run it again with --yes (and --name to choose the name).");
      return 2;
    }
    const a = (await d.prompt("Create this project? [y]es / [n]o / [r]ename: ")).trim().toLowerCase();
    if (a === "y" || a === "yes") break;
    if (a === "r" || a === "rename") {
      const name = (await d.prompt("Project name: ")).trim();
      if (name) plan = planStart(facts, { canWrite, name });
      if (plan.kind !== "create") return 1;   // cannot happen: the same facts, only the name changed
      continue;
    }
    d.print("  Nothing was created.");
    return 1;
  }
  const create = plan;

  const repoOfIssue = new Map(facts.map((f) => [f.ref.url, f.repos[0] ?? null] as const));
  const made = await d.createProject({
    name: create.name,
    repos: create.repos.map((r: RepoRef) => `${r.owner}/${r.name}`),
    existingItems: create.issues.map((i) => ({ ref: i, repo: repoOfIssue.get(i.url) ?? null })),
  });
  for (const l of made.lines) d.print(l);
  if (!made.ok) return 1;
  const ref = made.created.board!.ref;

  // Moves — AFTER the issues are on the new board, so no issue is ever on none (Q1 → a).
  const stuck: string[] = [];
  for (const m of create.moves) {
    const r = await d.tracker.removeFromProject(m.from, m.issue);
    if (r.ok) d.print(`  Moved:   ${short(m.issue)} off board ${board(m.from)}`);
    else stuck.push(`  ✗ ${short(m.issue)} is still on board ${board(m.from)} as well — ${r.reason}. Remove it there by hand.`);
  }
  for (const l of stuck) d.print(l);

  if (!(await d.boardReady(made))) {
    d.print("The new board does not list its anchor yet — GitHub's project index can lag a minute behind. Nothing is wrong;");
    d.print(`  finish with:  gov work --project '^PRJ-${ref.number}-' --seed   then   gov task ${issueUrls.join(",")}`);
    return 1;
  }
  return finish(d, ref.number, true, issueUrls, o);
}

/** Set the project up, start the task, then open the agent — the order a session needs. */
async function finish(d: StartFromIssuesDeps, boardNumber: number, seed: boolean, issueUrls: readonly string[], o: StartFromIssuesOpts): Promise<number> {
  const setUp = await d.openProject({ boardNumber, seed, launch: false });
  if (setUp.code !== 0 || !setUp.projectDir) {
    d.print(`  The project on board #${boardNumber} is not set up here — fix what gov work said, then: gov task ${issueUrls.join(",")}`);
    return setUp.code || 1;
  }
  const t = await d.runTask(setUp.projectDir, issueUrls);
  if (t !== 0) {
    d.print(`  gov task did not finish — the project is set up at ${setUp.projectDir}; fix what it said and run: gov task ${issueUrls.join(",")}`);
    return t;
  }
  if (o.noLaunch) return 0;
  return (await d.openProject({ boardNumber, seed: false, launch: true })).code;
}
