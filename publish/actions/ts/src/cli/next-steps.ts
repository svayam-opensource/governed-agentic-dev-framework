// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * What to do now — for the two people who reach the end of setup (#186).
 *
 * It used to end with *"gov is ready in this shell. Try: gov"*, which tells you the
 * tool works and nothing about what you came to do. An adopter has an organization
 * to settle before anyone else can be invited into it; a joiner has none of that
 * and needs the opposite reassurance — that the rules are already decided, and
 * where to read them.
 *
 * Three routes are given for the review, deliberately. The governed one is the
 * point of the framework, and saying so while pretending the other two do not exist
 * would be a lie an admin sees through immediately: they have write access to that
 * repository and will use GitHub or their editor if that is faster. Naming which is
 * governed and which is not respects that, and makes the choice a decision rather
 * than a workaround. Under the rule model a push straight to main breaks GOV-FRM-040
 * (adoption walk #7), so B says so rather than instructing it, and C is recommended.
 */

import { paint } from "./format.js";
import { STEP_RULE } from "./checklist.js";

export interface NextStepsFacts {
  readonly orgSlug: string;
  readonly githubOrg: string;
  readonly workspaceRepo: string;
  readonly workspacePath: string;
}

const p = (f: NextStepsFacts): { home: string; slug: string } => ({
  home: f.workspacePath || `~/.gov/${f.orgSlug.toLowerCase()}/gov_repo`,
  slug: f.orgSlug.toLowerCase(),
});

const RULE = "=".repeat(88);

export function adopterNextSteps(f: NextStepsFacts, color = false): readonly string[] {
  const { home, slug } = p(f);
  return [
    "",
    RULE,
    `  ${paint("Install complete \u2014 for ADOPTERS", "head", color)}`,
    RULE,
    "",
    "Governance is installed and ready.",
    "",
    "Before you invite anyone else in — the policy owner, the architecture owners,",
    "your developers — there is one thing only you can do first: the policies that",
    "arrived are the framework's starting position, not your organization's.",
    "",
    "  Review the seeded policies, and change what does not fit.",
    "",
    "Three ways, and they differ in more than convenience:",
    "",
    "  A. On GitHub — read-only, quickest to skim",
    "     1. Go to https://github.com/" + f.githubOrg,
    `     2. Open ${f.workspaceRepo}`,
    "     3. Read framework/framework-specification.md",
    "",
    "  B. In your editor (VS Code, Cursor, Eclipse…) — direct, and UNGOVERNED",
    `     Open ${home} and edit. But a change pushed straight to main breaks`,
    "     GOV-FRM-040 — every change lands by a pull request someone authorized",
    "     approves — and the framework's own check records it as a violation.",
    "     If you edit here, push to a branch and open a pull request; better, use C.",
    "",
    "  C. Through gov — the governed way, and the one recommended",
    "     1. Run:  gov",
    "     2. Choose  1. Work",
    "     3. Pick the practice project, \"Make the policy ours\"",
    "     Your changes land on a project branch and arrive as a pull request, which",
    "     is how every change will work once other people are involved.",
    "",
    `Your workspace: ${home}`,
    `Projects will be cloned under: ~/.gov/${slug}/projects/`,
    "",
    // EVERY DESCRIPTION UNDER A PATH THAT EXISTS (adoption walk #6). Two of these lost their paths when the split
    // renamed the documents, and printed as captions for nothing; a test now holds each path against the seed.
    "Read these, in this order — the full paths, so nothing has to be guessed:",
    `  ${home}/policies/common/authorized-representatives.md`,
    "      who is accountable for what. Every role currently points at you.",
    `  ${home}/framework/framework-specification.md`,
    "      how the framework works — read chapters 3 and 6 before changing anything",
    `  ${home}/policies/common/data-classification.md`,
    "      what may never leave your organization",
    `  ${home}/agent/session-protocol.md`,
    "      what every agent reads before it touches anything",
    "",
    `  ${home}/org-config.yaml`,
    "      your organization's values. Do NOT hand-edit it — gov writes this file,",
    "      and a value changed here that gov does not know about is a value that",
    "      disagrees with the tool reading it.",
    "",
    RULE,
    "",
  ];
}

/** What the joiner's screen may assume about the repository it just cloned (F15). */
export interface JoinerScreenFacts {
  /** Does this repo-relative path exist in the cloned repository? Absent: every listed path is assumed to. */
  readonly exists?: (rel: string) => boolean;
  /** Can gov start work in it as it stands? false: the "start working" steps are left out — the caller explains. */
  readonly canStartWork?: boolean;
}

/** The joiner's reading list: a path, then what it is for. */
const JOINER_READING: readonly (readonly [string, readonly string[]])[] = [
  ["framework/framework-specification.md", [
    "how work is organized, what must be reviewed, and what your AI assistant",
    "must do before it touches anything"]],
  ["agent/session-protocol.md", ["what your agent reads at the start of every session"]],
  ["policies/common/authorized-representatives.md", ["who to ask when something here does not fit"]],
  ["framework/common/guides/path-joiner.md", ["the day-to-day: starting work, finishing it, and what gov does for you"]],
];

export function joinerNextSteps(f: NextStepsFacts, color = false, facts: JoinerScreenFacts = {}): readonly string[] {
  const { home, slug } = p(f);
  // ONLY PATHS THAT EXIST (F15). A repository on an older framework does not have half of these, and a reading list
  // of files that are not there is the first thing a joiner would try, and fail at.
  const reading = JOINER_READING.filter(([rel]) => facts.exists?.(rel) ?? true);
  const canStart = facts.canStartWork ?? true;
  return [
    "",
    RULE,
    `  ${paint("Install complete \u2014 for JOINERS", "head", color)}`,
    RULE,
    "",
    "You are set up, and there is nothing for you to configure.",
    "",
    "Your organization has already decided how work is governed here. Those decisions",
    "are in your workspace, and they apply to you from now on — which means the useful",
    "next step is reading them, not changing them.",
    ...(reading.length ? ["", "  Read first:", ...reading.flatMap(([rel, about]) => [`    ${home}/${rel}`, ...about.map((a) => `      ${a}`)])] : []),
    ...(canStart ? [
      "",
      "  Then start working:",
      "    1. Run:  gov",
      "    2. Choose  1. Work",
      "    3. Pick a project you are assigned to",
      "       gov clones it, puts you on the project branch, and opens your agent with",
      "       the rules already loaded.",
    ] : []),
    "",
    `Your workspace: ${home}`,
    // "Cloned", never "created": the repository already existed, and telling a joiner they created it is the one
    // sentence that could make them think they had done something to their organization.
    ...(f.githubOrg && f.workspaceRepo ? [`  cloned from https://github.com/${f.githubOrg}/${f.workspaceRepo} — nothing was created in your organization`] : []),
    `Projects will be cloned under: ~/.gov/${slug}/projects/`,
    "",
    "If a rule gets in your way, propose a change rather than working around it:",
    "  gov knowledge propose <short-name>",
    "It goes to whoever owns that area, as a pull request. That is the whole point.",
    "",
    RULE,
    "",
  ];
}

/**
 * THE SVAYAM MARK (PRJ-121 F239, Policy Owner 2026-12-11): the gear-and-S logo as seven lines of block text, with the
 * words on the middle line. Painted orange like every other line in gov's own voice; plain without colour.
 */
export const SVAYAM_MARK: readonly string[] = [
  "    ▄▄ ▄▄ ▄▄",
  "  ▄██████████▄",
  " ███ ▄▀▀▀▀▀ ███",
  "▀██  ▀▄▄▄▄   ██▀    Governance with Svayam",
  " ███  ▄▄▄▄▀ ███",
  "  ▀██████████▀",
  "    ▀▀ ▀▀ ▀▀",
];

export interface ClosingFacts {
  readonly role: "adopter" | "joiner";
  /** The organization's name as org-config.yaml records it; null when it cannot be read. */
  readonly orgName: string | null;
  /** The governance workspace on this machine. */
  readonly workspacePath: string | null;
  /** Where gov clones project work, e.g. `~/.gov/acme/projects`; null when unknown. */
  readonly projectsPath?: string | null;
}

/**
 * THE LAST THING THE INSTALL SAYS (PRJ-121 F239, Policy Owner ruling 2026-12-11) — replacing the "Final status" list
 * and the long "Install complete" texts. It is printed just BEFORE the last question, because a yes there launches
 * the agent and takes the terminal: after it, the greeting would never be read.
 */
export function closingLines(f: ClosingFacts, color = false): readonly string[] {
  const org = f.orgName && f.orgName.trim() ? f.orgName.trim() : "your organization";
  const notes = f.role === "adopter"
    ? [
      "3. Before inviting anyone, review the policies in your practice project, \"Make the policy ours\".",
      `4. So checks in your code repositories can read these rules, run:  ${paint("gov app setup", "ask", color)}`,
    ]
    : [`3. If a rule gets in your way, propose a change:  ${paint("gov knowledge propose <name>", "ask", color)}`];
  // No opening rule: the step before it has just closed with one.
  return [
    "",
    ` ${paint("Install is now finished.", "head", color)}`,
    "",
    "  Remember —",
    `  1. Always start your work with:  ${paint("gov work", "ask", color)}`,
    `  2. This ensures your work follows the policies ${org} has put in place.`,
    ...notes.map((n) => `  ${n}`),
    ...(f.workspacePath ? [`  Your workspace: ${f.workspacePath}`] : []),
    ...(f.projectsPath ? [`  Your projects:  ${f.projectsPath}`] : []),
    "",
    ...SVAYAM_MARK.map((l) => ` ${paint(l, "head", color)}`),
    STEP_RULE,
  ];
}
