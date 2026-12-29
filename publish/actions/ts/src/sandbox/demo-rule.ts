// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The practice rule: ONE organization rule, there from the start (never added mid-tour: changing rendered rules writes
 * a `rules-pending` marker that stops `gov task`, `merge` and `close` until the session restarts).
 *
 * It is a real rule row of the real kind: a clause in the organization's policy prose, a row in
 * policies/rules/rules.yaml whose `source.sha` is the sha of that clause, and a check bound to the `gov close` gate. The
 * check is the built-in `gov-builtin/naming` (no subscription, no network): `gov close` refuses unless the branch is named
 * the way gov names project branches. It passes in the tour, so the learner sees a rule judged without being stopped by it.
 */
import { policySections } from "../rules/checks/sections.js";

export const DEMO_RULE_ID = "GOV-ACME-001";
export const NOTE_RULE_ID = "GOV-ACME-002";
const SECTION = "9";
const NOTE_SECTION = "10";

export const DEMO_CLAUSE = [
  "## 9. Practice rule (sandbox)",
  "",
  "A project is closed only from a branch named the way gov names project branches: it starts with `BRNCH-`.",
  "",
].join("\n");

export const NOTE_CLAUSE = [
  "## 10. Review note (sandbox)",
  "",
  "A project is closed only after its knowledge folder holds a short review note: `knowledge/review-note.md`.",
  "",
].join("\n");

/** The organization's policy prose with the practice clause added at the end. */
export function withDemoClause(policy: string): string {
  const trimmed = policy.replace(/\s+$/, "");
  return `${trimmed}\n\n${DEMO_CLAUSE}\n${NOTE_CLAUSE}`;
}

/** The rule row for the practice clause, with the sha of the clause as it stands in `policy`. */
export function demoRuleRows(policy: string, version: string, date: string): string {
  const sec = policySections(policy).find((s) => s.section === SECTION);
  if (!sec) throw new Error(`the practice clause (section ${SECTION}) is not in the policy text`);
  const note = policySections(policy).find((s) => s.section === NOTE_SECTION);
  if (!note) throw new Error(`the practice clause (section ${NOTE_SECTION}) is not in the policy text`);
  return [
    "# The practice rule of the sandbox. It is a real row: the clause is section 9 of policies/org-policy.md.",
    `- id: ${DEMO_RULE_ID}`,
    `  source: { doc: policies/org-policy.md, section: "${SECTION}", sha: "${sec.sha}" }`,
    "  expectation: \"A project is closed only from a branch whose name starts with BRNCH-.\"",
    "  statement: \"A project is closed only from a branch named the way gov names project branches: it starts with BRNCH-.\"",
    "  chapter: 7",
    "  actor: [everyone]",
    "  level: C03",
    "  checks:",
    "    - { on: { resource: gov.verb, event: close }, action: gov-builtin/naming, with: { subject: branch, pattern: \"^BRNCH-\" }, on_miss: fail }",
    `  start: { version: "${version}", date: "${date}" }`,
    "  end: null",
    "",
    `- id: ${NOTE_RULE_ID}`,
    `  source: { doc: policies/org-policy.md, section: "${NOTE_SECTION}", sha: "${note.sha}" }`,
    "  expectation: \"A project is closed only after knowledge/review-note.md exists.\"",
    "  statement: \"A project is closed only after it has a review note, knowledge/review-note.md.\"",
    "  chapter: 7",
    "  actor: [everyone]",
    "  level: C03",
    "  checks:",
    "    - { on: { resource: gov.verb, event: close }, action: gov-builtin/file-required, with: { require: \"knowledge/review-note.md\" }, on_miss: fail }",
    `  start: { version: "${version}", date: "${date}" }`,
    "  end: null",
    "",
  ].join("\n");
}
