// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE MENU'S WAY INTO "START FROM ISSUES" (gadf#479). `gov work <issue-ref>`, `--issues`, `--parent` and `--pick`
 * exist on the command line; a person who only ever uses the menu would never find them. So the menu's Work asks
 * first, with Enter keeping what Work always did:
 *
 *   Work ─► How do you want to start?
 *             1) continue <project>   (Enter)            ─► the guided work flow on the project you stand in
 *                                                           (shown only inside a project)
 *             2) start or continue a project             ─► the guided work flow's project list
 *             3) start from issue(s)                     ─► Name the issues ─► the same executor as `gov work`
 *             0) back
 *
 * The same choices in the project and the governed context (owner, 2026-12-28: either way you end up in a project).
 * Outside a project there is nothing to continue, so the list starts at "start or continue a project" (Enter).
 *
 * Pure over an asker and a printer, so it is tested without a terminal. Decision: PRJ-143 decisions.md D1·12.
 */
import type { StartFromIssuesOpts } from "./work-from-issues.js";

/** How the issues are named — exactly what the `gov work` flags would have passed. */
export type IssueNaming = Pick<StartFromIssuesOpts, "refs" | "query" | "parent" | "pick">;

export type WorkStart =
  /** The guided work flow; `current` = on the project the person stands in, else its project list. */
  | { readonly kind: "project"; readonly current: boolean }
  | { readonly kind: "issues"; readonly naming: IssueNaming }
  | { readonly kind: "back" };

export interface WorkStartIo {
  readonly prompt: (q: string) => Promise<string>;
  readonly print: (l: string) => void;
}

/** The four ways, in the order the help lists them; each `ask` is the follow-up question (none for the picker). */
const WAYS: readonly { readonly label: string; readonly ask?: string; readonly as: (text: string) => IssueNaming }[] = [
  { label: "type issue references (owner/repo#12, api#12 or URLs; several: comma-separated)", ask: "  Issues: ", as: (refs) => ({ refs }) },
  { label: "search, in your work tracker's own query language (on GitHub: label:bug milestone:\"v3\")", ask: "  Query: ", as: (query) => ({ query }) },
  { label: "a parent issue's open sub-issues", ask: "  Parent issue: ", as: (parent) => ({ parent }) },
  { label: "pick from your open assigned issues", as: () => ({ pick: true }) },
];

/**
 * Ask how to start. `currentProject` is the project the person stands in, if any (Work then continues it).
 * Enter at the first question keeps the old behaviour; Enter or 0 at the second goes back to the first; an empty
 * answer to a follow-up goes back to the ways.
 */
export async function askWorkStart(io: WorkStartIo, currentProject?: string): Promise<WorkStart> {
  const opts: { readonly label: string; readonly pick: () => Promise<WorkStart | null> }[] = [
    ...(currentProject ? [{ label: `continue ${currentProject}`, pick: async () => ({ kind: "project", current: true }) as const }] : []),
    { label: currentProject ? "start or continue another project" : "start or continue a project", pick: async () => ({ kind: "project", current: false }) as const },
    { label: "start from issue(s) — gov opens the project they are on, or creates one", pick: async () => { const n = await askNaming(io); return n ? { kind: "issues", naming: n } as const : null; } },
  ];
  for (;;) {
    io.print("");
    io.print("  How do you want to start?");
    opts.forEach((o, i) => io.print(`     ${i + 1}) ${o.label}${i === 0 ? "   (Enter)" : ""}`));
    io.print("     0) back");
    const a = (await io.prompt("  Choose [1]: ")).trim().toLowerCase();
    if (a === "0") return { kind: "back" };
    // `i` is "issues" whichever number it has in this context.
    const o = a === "" ? opts[0] : a === "i" ? opts[opts.length - 1] : Number.isInteger(Number(a)) ? opts[Number(a) - 1] : undefined;
    if (!o) { io.print("  unknown choice"); continue; }
    const r = await o.pick();
    if (r) return r;
  }
}

/** The second question; null = back. */
async function askNaming(io: WorkStartIo): Promise<IssueNaming | null> {
  for (;;) {
    io.print("");
    io.print("  Name the issues:");
    WAYS.forEach((w, i) => io.print(`     ${i + 1}) ${w.label}`));
    io.print("     0) back");
    const a = (await io.prompt("  Choose: ")).trim();
    if (a === "" || a === "0") return null;
    const way = WAYS[Number(a) - 1];
    if (!way || !Number.isInteger(Number(a))) { io.print("  unknown choice"); continue; }
    if (!way.ask) return way.as("");
    const text = (await io.prompt(way.ask)).trim();
    if (text) return way.as(text);
  }
}
