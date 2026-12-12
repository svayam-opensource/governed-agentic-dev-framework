// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The whole adoption, on one screen, ticked off as it happens (#186).
 *
 * Adoption is a dozen steps across two processes — a shell installer that has no
 * Node yet, then `gov` itself — and an adopter met them one surprise at a time:
 * a prompt with no idea how many more were coming, an install that seemed finished
 * and then asked for something else, a browser sign-in arriving out of nowhere. The
 * complaint underneath every one of those was the same: *what is this going to do,
 * and how far along am I?*
 *
 * DERIVED, NOT RECORDED. There is no progress file, and there must not be: two
 * processes writing one would disagree, and a stale tick is worse than no tick.
 * Every item is a question gov can answer by looking — is Node here, is `gh` signed
 * in, does the workspace resolve — so the list is recomputed each time it is shown
 * and cannot drift from the machine it describes.
 *
 * The steps an installer owns (Node, gov itself) are ticked by the time gov can run
 * at all, which is why they are safe to derive too: if you are reading this list,
 * they are done.
 */

import { paint } from "./format.js";
import { phase } from "../log.js";

/** What gov can see about how far adoption has got. */
export interface ChecklistFacts {
  readonly gitPresent: boolean;
  readonly ghPresent: boolean;
  readonly ghAuthenticated: boolean;
  readonly ghScopesOk: boolean;
  readonly gitIdentityOk: boolean;
  readonly workspaceResolves: boolean;
  readonly orgActive: string | null;
  readonly workspacePath: string | null;
  readonly orgSlug: string | null;
  /** Adopter (founding) or joiner. Null before the question is answered. */
  readonly role: "adopter" | "joiner" | null;
  /** The ids in the org's approved_agents block, if it has one yet (#196). */
  readonly approvedAgents?: readonly string[];
  /**
   * Has the org ANSWERED the agent question — including answering `none` (structure-only)?
   *
   * Separate from `approvedAgents` because an empty list is an answer, and the tick is about the
   * DECISION, not about its size. An organization that adopted gov for its process alone had step
   * 8b shown as outstanding for ever, on the closing screen of an adoption it had completed —
   * "Choose which AI agents this organization allows", against a choice it had just made.
   *
   * Absent → derived from the list, which is what every caller did before this existed.
   */
  readonly agentsChosen?: boolean;
  /**
   * Whether the starter project's review issue is closed — which is what "the
   * policies were reviewed" MEANS here, so even the soft step derives (#196, Q12).
   */
  readonly policiesReviewed?: boolean;
  /** The package manager, so the commands shown are the ones that will run. */
  readonly installCmd?: { readonly git: string; readonly ghRepo?: string; readonly gh: string };
}

export interface ChecklistItem {
  readonly n: string;
  readonly done: boolean;
  readonly text: string;
  /** Indented under its parent. */
  readonly sub?: boolean;
}

const or = (v: string | null | undefined, placeholder: string): string => (v && v.trim() ? v : placeholder);

/**
 * The list. Numbering matches what the adopter was shown a moment ago, so an item
 * does not change its number as the run progresses — a checklist whose lines move
 * is not a checklist.
 */
export function checklist(f: ChecklistFacts): readonly ChecklistItem[] {
  const slug = or(f.orgSlug, "<org-slug>");
  const home = or(f.workspacePath, `~/.gov/${slug}/gov_repo`);
  // From the slug, lowercased, because that is how the directory is actually named —
  // a status line that shows a path nobody has is worse than showing none.
  const projects = `~/.gov/${slug.toLowerCase()}/projects`;
  const items: ChecklistItem[] = [
    // If this list is being rendered, gov is running, which needs Node 24. Both are
    // therefore done by construction rather than by memory.
    { n: "1", done: true, text: "Install Node 24" },
    { n: "2", done: true, text: "Install gov, the governance client" },
    { n: "3", done: f.gitPresent, text: `Install git${f.installCmd ? `  (${f.installCmd.git})` : ""}` },
    { n: "4", done: f.ghPresent, text: "Install gh, the GitHub CLI" },
  ];
  if (f.installCmd?.ghRepo) {
    items.push({ n: "4a", sub: true, done: f.ghPresent, text: `Add GitHub's package repository  (${f.installCmd.ghRepo})` });
    items.push({ n: "4b", sub: true, done: f.ghPresent, text: `Install gh  (${f.installCmd.gh})` });
  }
  items.push(
    { n: "5", done: f.ghAuthenticated && f.ghScopesOk, text: "Authorize gov for GitHub  (gh auth login -s repo,read:org,project)" },
    { n: "6", done: f.gitIdentityOk, text: "Configure git  (git config --global user.name / user.email)" },
    { n: "7", done: f.workspaceResolves, text: `Create the governance workspace folder at ${home}` },
  );

  // STEP 8 IS THE ONE THAT DIFFERS BY ROLE, and only this one. An adopter founds an
  // organization; a joiner clones one that exists. Listing the founding steps against
  // a joiner's name would be a list of things they must not do.
  //
  // BEFORE THE ROLE IS KNOWN, neither branch is shown. It used to fall through to the
  // adopter's — so someone who had not yet been asked whether they were adopting or
  // joining was shown five steps about founding an organization, as though the answer
  // were already given.
  const built = f.workspaceResolves;
  if (f.role === null) {
    items.push({ n: "8", done: built, text: "Set your organization up (adopters) — or bring in your org's (joiners)" });
  } else if (f.role === "joiner") {
    items.push({ n: "8", done: built, text: "Bring in your organization's governance repository (joiners)" });
    items.push({ n: "8a", sub: true, done: built, text: `Clone it to ${home}` });
  } else {
    items.push({ n: "8", done: built, text: "Set your organization up (adopters)" });
    items.push({ n: "8a", sub: true, done: built, text: `Create the governance repository at ${home}, from the framework template` });
    // The one decision adoption cannot defer — and `none` is one of its answers (2026-09-28):
    // everyone who joins is offered exactly what is chosen here, and an org may choose that
    // nothing is. Ticked on the ANSWER, not on the list being non-empty.
    items.push({ n: "8b", sub: true, done: f.agentsChosen ?? Boolean(f.approvedAgents?.length), text: "Choose which AI agents this organization allows" });
    items.push({ n: "8c", sub: true, done: built, text: "Seed the starter policies and agent harness into it" });
    items.push({ n: "8d", sub: true, done: built, text: "Replace the framework's placeholders with your organization's values" });
    items.push({ n: "8e", sub: true, done: built, text: "Commit and push it to your organization" });
    items.push({ n: "8f", sub: true, done: f.policiesReviewed ?? false, text: "Review the seeded policies and make them yours" });
  }

  items.push(
    { n: "9", done: Boolean(f.orgActive), text: "Finish setting up this machine" },
    { n: "9a", sub: true, done: Boolean(f.orgActive), text: `Activate the org — ${or(f.orgActive, "<your GitHub org>")} → ${home}` },
    { n: "9b", sub: true, done: f.workspaceResolves, text: `Prepare the project work root at ${projects}` },
  );
  return items;
}

/**
 * `color` off by default (#204): the tick is the meaning, and the colour only makes it easier
 * to find. A done item's text is dimmed rather than its tick recoloured twice — the eye is
 * looking for what is LEFT, and dimming what is finished is what puts it there.
 */
export function renderChecklist(items: readonly ChecklistItem[], color = false): readonly string[] {
  const width = Math.max(...items.map((i) => i.n.length));
  return items.map((i) => {
    const num = `${i.n}.`.padEnd(width + 1);
    const box = i.done ? `[${paint("\u2713", "mark", color)}]` : "[ ]";
    return `  ${i.sub ? "   " : ""}${num} ${box} ${i.done ? paint(i.text, "dim", color) : i.text}`;
  });
}

const RULE = "=".repeat(88);

/** Shown once, before anything runs, so nobody meets these one surprise at a time. */
export function checklistPreamble(color = false): readonly string[] {
  return [
    "",
    RULE,
    `  ${paint("What to expect", "head", color)}`,
    RULE,
    "  · Nothing is installed or changed without being shown to you first.",
    "  · Each step reports as it completes, so you always know how far along you are.",
    "  · Some steps only you can do — a browser sign-in, an administrator password,",
    "    a name for your organization. gov will stop and ask.",
    "",
  ];
}

/**
 * The banner that opens one step, so the run reads as the plan did.
 *
 * AND ONE PHASE MARKER IN THE RUN LOG (spec 04 §5, #276): the timed walk is cut from the log, so every banner is
 * also a timestamp — written HERE, where the banner is made, so no call site can show a step the log missed.
 * Log only (log.ts rule 1: silent on screen); with no run started it writes nothing.
 */
export function stepBanner(item: ChecklistItem, color = false): readonly string[] {
  phase(`step-${item.n}`, "gov-work:cli:checklist", { text: item.text });
  return ["", "", RULE, paint(`===> ${item.n}. ${item.text}`, "head", color), ""];
}

/** The line that closes it — and its `step-<n>-done` marker, for the same reason as the banner's. */
export function stepDone(item: ChecklistItem, ok = true, color = false): string {
  phase(`step-${item.n}-done`, "gov-work:cli:checklist", { ok });
  return `===> ${item.n}. [${ok ? paint("\u2713", "mark", color) : " "}] ${item.text}`;
}

/**
 * The whole list again, with a heading that tells the truth about where you are.
 *
 * It said "Final status" at the end of `doctor --fix` — with the organization still
 * to set up, five unticked steps on screen, and the next question already queued.
 * A heading that announces an ending which has not come teaches the reader to
 * distrust the rest of the screen.
 */
export function statusSoFar(items: readonly ChecklistItem[], color = false): readonly string[] {
  const remaining = items.filter((i) => !i.done && !i.sub).length;
  return [
    "",
    RULE,
    `  ${paint(remaining
      ? `Where things stand \u2014 ${remaining} step(s) still to go`
      : "Where things stand \u2014 everything on this machine is done", "head", color)}`,
    RULE,
    ...renderChecklist(items, color),
    "",
  ];
}

/**
 * The end, and meant to be kept — which is why every path is spelled out rather
 * than referred to.
 */
export function finalStatus(items: readonly ChecklistItem[], color = false): readonly string[] {
  return [
    "",
    RULE,
    `  ${paint("Final status \u2014 worth a screenshot. These paths are also in your org-config.yaml.", "head", color)}`,
    RULE,
    ...renderChecklist(items, color),
    "",
  ];
}

/** Shown again as work completes, so "how far along am I" never needs asking. */
export function checklistProgress(items: readonly ChecklistItem[], color = false): readonly string[] {
  const done = items.filter((i) => i.done && !i.sub).length;
  const total = items.filter((i) => !i.sub).length;
  return ["", `Progress \u2014 ${done} of ${total} done:`, "", ...renderChecklist(items, color), ""];
}

/**
 * WHICH CHECKLIST ITEM A `doctor --fix` STEP IS (PRJ-121, 2026-09-22).
 *
 * The run used to pick an item by looking for the FIRST WORD of the fix id anywhere in the item text:
 * `"gh repo"`, `"gh"` and `"gh auth"` all begin `gh`, so all three were headed and ticked as step 4. On a walk,
 * `===> 4. [✓] Install dependency — gh` printed after only ADDING GitHub's package repository — gh was not yet
 * installed, so the tick was false — then twice more; signing in to GitHub (step 5) ran under step 4's name, and
 * `git identity` (step 6) had no heading at all. The final checklist was right; the live run was not.
 *
 * An explicit table, because the ids and the numbers are both gov's own and neither should be guessed from prose.
 * Each id lists its preferences in order: `4a`/`4b` exist only when GitHub's repository has to be added first, so
 * `gh repo` and `gh` fall back to `4` otherwise.
 */
const ITEM_FOR_FIX: Readonly<Record<string, readonly string[]>> = {
  "git": ["3"],
  "gh repo": ["4a", "4"],
  "gh": ["4b", "4"],
  "gh auth": ["5"],
  "gh scopes": ["5"],
  "git identity": ["6"],
};
export function itemForFix(fixes: string, items: readonly ChecklistItem[]): ChecklistItem | undefined {
  for (const n of ITEM_FOR_FIX[fixes] ?? []) {
    const it = items.find((i) => i.n === n);
    if (it) return it;
  }
  return undefined;
}

/**
 * ONE STEP, ONE SHAPE (PRJ-121 F239, Policy Owner ruling 2026-12-11) — the same as install.sh's step_head / step_end:
 *
 *     Step 3 — Install git            bold orange
 *       → sudo dnf install -y git     sub-steps, the terminal's own colour
 *       ✓ git installed               orange ✓ (or "(already present)")
 *     ============================    the rule before the next step
 *
 * Each heading and ending is also a phase marker in the run log (spec 04 §5), as stepBanner's were.
 */
export const STEP_RULE = "=".repeat(60);

/** Steps 3–6 as `gov doctor --fix` numbers them — the words install.sh lists before step 1. */
export const MACHINE_STEPS: ReadonlyArray<{ readonly n: string; readonly text: string; readonly present: string }> = [
  { n: "3", text: "Install git", present: "git" },
  { n: "4", text: "Install gh, the GitHub CLI", present: "gh" },
  { n: "5", text: "Authorize gov for GitHub", present: "signed in to GitHub" },
  { n: "6", text: "Configure git", present: "git knows your name and email" },
];

/** Which of steps 3–6 a `doctor --fix` step belongs to. */
const STEP_OF_FIX: Readonly<Record<string, string>> = {
  "git": "3", "gh repo": "4", "gh": "4", "gh auth": "5", "gh scopes": "5", "git identity": "6",
};
export function machineStepOf(fixes: string): string | undefined { return STEP_OF_FIX[fixes]; }

export function stepHeading(n: string, text: string, color = false): readonly string[] {
  phase(`step-${n}`, "gov-work:cli:checklist", { text });
  return ["", paint(`Step ${n} — ${text}`, "head", color)];
}

export function stepEnding(n: string, ok = true): string {
  phase(`step-${n}-done`, "gov-work:cli:checklist", { ok });
  return STEP_RULE;
}
