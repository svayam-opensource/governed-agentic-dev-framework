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
 * The issues come one of four ways (slice 3), each turned into one list before anything else happens:
 *
 *   refs    api#12,api#13          as typed
 *   query   --issues '<query>'     the tracker's own query language (`findItems`) ─┐ shown, and confirmed before
 *   parent  --parent <ref>         its open children (`childrenOf`)               ─┘ a route (a create confirms anyway)
 *   pick    --pick                 a numbered list of the invoker's open issues (`assignedToMe`); the pick confirms
 *
 * More than {@link MAX_GROUP} → stop and ask to narrow it. Nothing here parses a query: the tracker does (D1·8).
 *
 * Pure over injected deps — the tracker port, and the CLI's own work flow / task as functions — so it is tested
 * with the memory ports. Decisions: PRJ-143 knowledge/decisions.md D1.
 */
import type { FoundItem, FoundItems, ItemRef, ParsedItemRef, ProjectRef, WorkTrackerPort } from "../ports/work-tracker.js";
import type { RepoRef } from "../ports/vcs.js";
import type { ProjectOutcome, ProjectRequest } from "../project/create.js";
import {
  MAX_GROUP, STARTED_FROM_ISSUES_LABEL, deriveProjectName, describePlan, parseIssueList, parsePickSelection, planStart,
  type IssueFacts, type StartPlan,
} from "../project/start-from-issues.js";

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

/** Exactly one of `refs`, `query`, `parent`, `pick` names the issues. */
export interface StartFromIssuesOpts {
  /** The comma-separated references as typed. */
  readonly refs?: string;
  /** `--issues '<query>'` — in the tracker's own query language. */
  readonly query?: string;
  /** `--parent <ref>` — the open children of this item. */
  readonly parent?: string;
  /** `--pick` — choose from the invoker's open issues. */
  readonly pick?: boolean;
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

/** `gov work` flags that take a value — so the value is never read as the positional project or issue. */
export const WORK_VALUE_FLAGS: ReadonlySet<string> = new Set(["--project", "--agent", "--name", "--issues", "--parent"]);

/**
 * The positional argument of `gov work` (after the verb): the first word that is not a flag and not the value of
 * one. `gov work --issues 'label:bug'` once read its query as a project pattern; `--name x api#1` read `x`.
 */
export function workPositional(args: readonly string[]): string | undefined {
  return args.find((a, i) => !a.startsWith("--") && !(i > 0 && WORK_VALUE_FLAGS.has(args[i - 1]!)));
}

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

/** What naming the issues produced: the references, and for a group, a default name and whether a route must be confirmed. */
interface Named { readonly refs: readonly ParsedItemRef[]; readonly name?: string; readonly confirmRoute: boolean }

const unsupported = (d: StartFromIssuesDeps, what: string): number => {
  d.print(`This work tracker cannot ${what}, so gov cannot start work that way here. Name the issues instead: gov work <issue-ref>[,…]`);
  return 1;
};

/** A found group's checks, shared by query, parent and pick: none, or too many, stop. */
function checkGroup(d: StartFromIssuesDeps, got: FoundItems, none: string, narrow: string): number | null {
  if (got.items.length === 0) { d.print(none); return 1; }
  if (got.total > MAX_GROUP) {
    d.print(`${got.total} issues match — gov starts at most ${MAX_GROUP} at once. ${narrow}`);
    return 2;
  }
  return null;
}

const listLines = (items: readonly FoundItem[], numbered = false): string[] =>
  items.map((f, i) => `  ${numbered ? `${String(i + 1).padStart(2)}. ` : "• "}${f.short}  ${f.title}`);

/** Turn whichever way the issues were named into one list of references — or an exit code, with the reason printed. */
async function nameIssues(d: StartFromIssuesDeps, o: StartFromIssuesOpts): Promise<Named | number> {
  const t = d.tracker;
  const ways = [o.refs !== undefined, o.query !== undefined, o.parent !== undefined, o.pick === true].filter(Boolean).length;
  if (ways !== 1) {
    d.print("Name the issues one way: issue references, --issues '<query>', --parent <ref> or --pick.");
    return 2;
  }

  if (o.query !== undefined) {
    if (!t.findItems) return unsupported(d, "search for issues");
    if (!o.query.trim()) { d.print("--issues needs a query — e.g. --issues 'label:bug milestone:\"v3\"'"); return 2; }
    const got = await t.findItems(o.query, d.org, MAX_GROUP);
    if (!got.ok) { d.print(`gov could not search for issues — nothing was created: ${got.reason}`); return 1; }
    const stop = checkGroup(d, got.value, `No open issues match: ${o.query}`, "Narrow the query.");
    if (stop !== null) return stop;
    d.print(`${got.value.items.length} open issue(s) match ${o.query}:`);
    for (const l of listLines(got.value.items)) d.print(l);
    return { refs: got.value.items, confirmRoute: true };
  }

  if (o.parent !== undefined) {
    if (!t.childrenOf) return unsupported(d, "read an issue's sub-issues");
    if (!t.parseItemRef) return unsupported(d, "read issue references");
    const parent = t.parseItemRef(o.parent, d.org);
    if (!parent) { d.print(`Not an issue reference: ${o.parent}`); return 2; }
    const [item, kids] = await Promise.all([t.item(parent.ref), t.childrenOf(parent.ref, MAX_GROUP + 1)]);
    if (!item.ok) { d.print(`gov could not read ${parent.short} — nothing was created: ${item.reason}`); return 1; }
    if (!kids.ok) { d.print(`gov could not read the sub-issues of ${parent.short} — nothing was created: ${kids.reason}`); return 1; }
    // Closed children are done work, not part of the start; say how many were left out.
    const open = kids.value.items.filter((k) => k.state === "open");
    const closed = kids.value.items.length - open.length;
    const stop = checkGroup(d, { items: open, total: kids.value.total - closed }, `${parent.short} has no open sub-issues.`, "Start from a smaller parent, or name the issues.");
    if (stop !== null) return stop;
    d.print(`${parent.short} (${item.value.title}) has ${open.length} open sub-issue(s)${closed ? ` — ${closed} closed, left out` : ""}:`);
    for (const l of listLines(open)) d.print(l);
    // The project is named after the parent — it is the umbrella the person chose.
    return { refs: open, name: deriveProjectName({ short: parent.short, title: item.value.title }), confirmRoute: true };
  }

  if (o.pick) {
    if (!t.assignedToMe) return unsupported(d, "list the issues assigned to you");
    if (!o.interactive) { d.print("--pick needs a terminal. Name the issues instead: gov work <issue-ref>[,…] or --issues '<query>'"); return 2; }
    const got = await t.assignedToMe(d.org, MAX_GROUP);
    if (!got.ok) { d.print(`gov could not list your issues: ${got.reason}`); return 1; }
    const list = got.value.items;
    if (list.length === 0) { d.print(`No open issues in ${d.org} are assigned to you. Name the issues instead: gov work <issue-ref>[,…]`); return 1; }
    d.print(got.value.total > list.length
      ? `Your open issues — the ${list.length} most recently updated of ${got.value.total}:`
      : "Your open issues:");
    for (const l of listLines(list, true)) d.print(l);
    for (;;) {
      const a = await d.prompt("Work on which? (e.g. 1,3-5 or all; Enter to cancel): ");
      if (!a.trim()) { d.print("  Nothing was created."); return 1; }
      const picked = parsePickSelection(a, list.length);
      if (picked) return { refs: picked.map((i) => list[i]!), confirmRoute: false };
      d.print(`  Numbers from 1 to ${list.length}, ranges like 3-5, or all.`);
    }
  }

  if (!t.parseItemRef) return unsupported(d, "read issue references");
  const { refs, bad } = parseIssueList(o.refs ?? "", t.parseItemRef.bind(t), d.org);
  if (bad.length || refs.length === 0) {
    d.print(`Not issue references: ${bad.join(", ") || "(none given)"}`);
    d.print("  Name issues as a URL, owner/repo#n or repo#n, comma-separated — e.g. gov work api#12,api#13");
    return 2;
  }
  if (refs.length > MAX_GROUP) { d.print(`${refs.length} issues named — gov starts at most ${MAX_GROUP} at once.`); return 2; }
  return { refs, confirmRoute: false };
}

/** Ask yes/no; `--yes` answers yes, no terminal answers "run it with --yes" (exit 2). Null means go on. */
async function confirm(d: StartFromIssuesDeps, o: StartFromIssuesOpts, question: string): Promise<number | null> {
  if (o.yes) return null;
  if (!o.interactive) {
    d.print("");
    d.print("  Nothing was done. Without a terminal to confirm in, run it again with --yes.");
    return 2;
  }
  const a = (await d.prompt(question)).trim().toLowerCase();
  if (a === "y" || a === "yes") return null;
  d.print("  Nothing was done.");
  return 1;
}

/** Run `gov work <issue-ref>[,…]` (or `--issues`, `--parent`, `--pick`). Returns the exit code. */
export async function startFromIssues(d: StartFromIssuesDeps, o: StartFromIssuesOpts): Promise<number> {
  const named = await nameIssues(d, o);
  if (typeof named === "number") return named;
  const refs = named.refs;
  const shortOf = new Map(refs.map((r) => [r.ref.url, r.short]));
  const short = (i: ItemRef): string => shortOf.get(i.url) ?? i.url;

  const facts = await gatherFacts(d, refs);
  if (!facts) return 1;

  const canWrite = (b: ProjectRef): boolean => b.owner.toLowerCase() === d.org.toLowerCase() && d.canWriteBoard(b.number);
  const name = o.name ?? named.name;
  let plan: StartPlan = planStart(facts, { canWrite, ...(name ? { name } : {}) });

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
    // A group gov found (query, parent) is confirmed before its task starts; issues the person typed or picked are not.
    if (named.confirmRoute) {
      const c = await confirm(d, o, `Start work on these ${plan.issues.length} issue(s) there? [y/n]: `);
      if (c !== null) return c;
    }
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
    // So `gov merge` offers the close when the last of these issues lands (slice 4, D1·7).
    anchorLabels: [STARTED_FROM_ISSUES_LABEL],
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
