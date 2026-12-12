// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Which window a governed project opens in (PRJ-121 F197, Policy Owner ruling 2026-12-02):
 *
 * - A window with no folder open is reused, with no question — there is nothing in it to lose.
 * - Otherwise the `governed.openIn` setting decides: `new` or `current` without asking, `ask` (the default) asks.
 * - The question offers "Always …" answers; picking one writes `governed.openIn`, so it is asked once.
 */
export type WindowChoice = "new" | "current";
export type OpenIn = "ask" | WindowChoice;

export const NEW = "New window";
export const CURRENT = "This window";
export const ALWAYS_NEW = "Always a new window";
export const ALWAYS_CURRENT = "Always this window";
export const WINDOW_BUTTONS = [NEW, CURRENT, ALWAYS_NEW, ALWAYS_CURRENT] as const;

/** The choice made without asking, or undefined when the person must be asked. */
export function presetWindow(setting: unknown, windowHasFolder: boolean): WindowChoice | undefined {
  if (!windowHasFolder) return "current";
  return setting === "new" || setting === "current" ? setting : undefined;
}

/** What a button in the question means: where to open, and the setting to remember (for the "Always" ones). */
export function readWindowPick(pick: string | undefined): { where: WindowChoice; remember?: WindowChoice } | undefined {
  switch (pick) {
    case NEW: return { where: "new" };
    case CURRENT: return { where: "current" };
    case ALWAYS_NEW: return { where: "new", remember: "new" };
    case ALWAYS_CURRENT: return { where: "current", remember: "current" };
    default: return undefined;
  }
}
