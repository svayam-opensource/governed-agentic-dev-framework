// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * After `gov merge`: offer to close a project that was started from issues, once its last issue is done
 * (gadf#479 slice 4, PRJ-143 decisions D1·7 — "offer to close").
 *
 *   merge ok ─► anchor carries `from-issues`? ──no──► nothing (an ordinary project is closed when its owner says)
 *                   │yes
 *                   ▼
 *               every other item on the board closed? ──no──► nothing
 *                   │yes
 *                   ▼
 *               terminal? ──no──► say so, name `gov close`   (never closes unasked)
 *                   │yes
 *                   ▼
 *               "Close it now? [Y/n]" ──y──► gov close (its own gates decide)
 *                                      └n──► say how to close it later
 *
 * It never closes silently and never fails the merge: the merge has landed whatever this says. A tracker that
 * cannot be read is reported in one line and the offer is skipped.
 */
import type { ProjectRef, WorkTrackerPort } from "../ports/work-tracker.js";
import { STARTED_FROM_ISSUES_LABEL } from "../project/start-from-issues.js";

export interface OfferCloseDeps {
  readonly tracker: Pick<WorkTrackerPort, "items">;
  /** The project's anchor — its address and labels — or null when none is found. */
  readonly anchor: () => { readonly url: string; readonly labels: readonly string[] } | null;
  readonly interactive: boolean;
  readonly prompt: (question: string) => Promise<string>;
  readonly print: (line: string) => void;
  /** `gov close` in the project — its exit code. */
  readonly runClose: () => Promise<number>;
}

/** Offer the close when it is due. Returns `gov close`'s exit code if it ran, else null (the merge's code stands). */
export async function offerClose(d: OfferCloseDeps, board: ProjectRef): Promise<number | null> {
  const anchor = d.anchor();
  if (!anchor || !anchor.labels.includes(STARTED_FROM_ISSUES_LABEL)) return null;
  const items = await d.tracker.items(board);
  if (!items.ok) {
    d.print(`  (gov could not read board #${board.number} to see whether its work is done: ${items.reason})`);
    return null;
  }
  const open = items.value.filter((i) => i.ref.url !== anchor.url && i.state === "open");
  if (open.length > 0) return null;

  d.print("");
  d.print(`Every issue on board #${board.number} is closed — this project was started for them, and its work is done.`);
  if (!d.interactive) {
    d.print("  Close the project when you are ready:  gov close");
    return null;
  }
  const a = (await d.prompt("Close the project now? [Y/n]: ")).trim().toLowerCase();
  if (a === "" || a === "y" || a === "yes") return d.runClose();
  d.print("  Left open. Close it later with:  gov close");
  return null;
}
