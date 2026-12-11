// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * How a step reads while it runs (#204).
 *
 * Borrowed, deliberately, from IBM's Bob installer — which an adopter walking our path found
 * markedly easier to follow, and the difference was presentation rather than content:
 *
 *     Verifying Package Integrity          a NAMED PHASE, set off by blank lines
 *
 *     -> Fetching package checksum...      the arrow is under way, or informational
 *     ok Expected SHA256: ffaf815f...      the tick is a fact that is now true
 *
 * Two marks with two meanings is the whole idea. Ours used the tick for a finished step AND
 * for a heading, so the eye had nothing to sort by; and the output was dense enough that the
 * five-minute browser sign-in arrived with no visual break before it — which is how the PATH
 * reminder went unread in #186.
 *
 * The checklist (`checklist.ts`) answers "where am I in the whole run". This answers the same
 * question inside ONE step, and the two must not compete: no rules, no boxes, no second
 * numbering. A phase title and two marks.
 *
 * COLOUR IS THE SAME DISTINCTION, NOT DECORATION — and never the only carrier of meaning,
 * because it is the part most likely to be absent.
 */

/** Should this stream carry ANSI at all? */
export interface ColorFacts {
  /** is the destination a terminal? a pipe or a log file is not. */
  readonly isTty: boolean;
  /** the environment — `NO_COLOR`, `TERM`, `FORCE_COLOR` are read from it. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * `NO_COLOR` wins over everything except an explicit `FORCE_COLOR`, per no-color.org: it is
 * set by people who cannot read coloured output, and a tool that overrides it is not offering
 * a preference. `TERM=dumb` is the same answer from the terminal rather than the person.
 */
export function useColor(f: ColorFacts): boolean {
  if (f.env.FORCE_COLOR) return f.env.FORCE_COLOR !== "0";
  if (f.env.NO_COLOR !== undefined) return false;
  if (f.env.TERM === "dumb") return false;
  return f.isTty;
}

const ESC = "\u001b[";
/**
 * TWO COLOURS (PRJ-121 F239, Policy Owner ruling 2026-12-11). `head` and `mark` are gov's own voice — a step heading,
 * the ✓ · ! marks, an ending — in orange; `ask` is the ONLY cyan, kept for a question or instruction to the person.
 * Everything else is the terminal's own colour, and `red` is kept for a failure. Mirrors install.sh's MARK/HEAD/ASK.
 */
const CODES = { reset: `${ESC}0m`, bold: `${ESC}1m`, dim: `${ESC}2m`, red: `${ESC}31m`, mark: `${ESC}38;5;208m`, head: `${ESC}1;38;5;208m`, ask: `${ESC}1;36m` } as const;
export type Ink = keyof Omit<typeof CODES, "reset">;

/** Wrap in an ANSI code, or return the text untouched. The only place a code is written. */
export function paint(text: string, ink: Ink, on: boolean): string {
  return on ? `${CODES[ink]}${text}${CODES.reset}` : text;
}

/**
 * The vocabulary. Each returns LINES, so a caller composes them without deciding where the
 * blank lines go — that decision is what makes the phases legible, and it belongs here.
 */
export interface Reporter {
  /** A named phase: blank line, title, blank line. The reader's "where am I". */
  phase(title: string): readonly string[];
  /** Under way, or something worth knowing while waiting. */
  step(text: string): string;
  /** True as of now. Say WHAT is true — "Bob Shell 2.0.2 installed" beats "installed". */
  ok(text: string): string;
  /** Did not happen. Colour is the least of what says so; the mark and the words carry it. */
  fail(text: string): string;
  /**
   * It happened, AND there is a consequence the reader will meet later.
   *
   * The gap between `ok` and `fail` is where #209 lived: gov installed an agent successfully
   * and could not put it on the adopter's PATH, so `ok` was a half-truth and `fail` was wrong.
   * With only two marks the honest line had nowhere to go, and the code said nothing at all —
   * leaving `✓ installed and runnable` as the last word before `bob: command not found`.
   */
  warn(text: string): string;
  /** The end of a phase that succeeded, when the phase deserves an ending. */
  complete(text: string): readonly string[];
  /** YOU DO THIS NOW (F233, colour F239): a line asking the person to act. Cyan ▶, cyan text, `commands` in bold. */
  act(text: string): string;
}

/**
 * YOU DO THIS NOW (PRJ-121 F233, Policy Owner ruling 2026-12-10). Modelled on IBM Bob's installer: what the person
 * must do — answer, run, open, paste — is cyan with a cyan ▶ (F239: the only cyan), apart from gov's own voice (orange). A `command`
 * in backticks is shown bold, without the backticks. Leading spaces stay where they are, so indentation holds.
 */
export function actLine(text: string, on: boolean): string {
  if (!on) return text;
  const lead = /^\s*/.exec(text)![0];
  // TRAILING SPACES STAY OUTSIDE THE COLOUR: a question ends "…: " and the answer (or a secret's • bullets) follows
  // that space directly — the journey reads "skip: •" off the screen, and a reset code between them broke it.
  const trail = /\s*$/.exec(text.slice(lead.length))![0];
  const body = text.slice(lead.length, text.length - trail.length);
  const cyan = CODES.ask;
  const withCmds = body.replace(/`([^`]+)`/g, (_m, c: string) => `${CODES.bold}${c}${CODES.reset}${cyan}`);
  return `${lead}${cyan}\u25b6 ${withCmds}${CODES.reset}${trail}`;
}

/** Columns a string takes on a terminal: its length without colour codes (`ESC[…m`). */
export function visibleLength(text: string): number {
  return text.split("\u001b").map((part, i) => (i === 0 ? part : part.replace(/^\[[0-9;]*m/, ""))).join("").length;
}

/** A question as asked on the terminal (stderr): `actLine` with colour decided for stderr, the stream questions use. */
export function askLine(question: string): string {
  return actLine(question, useColor({ isTty: process.stderr.isTTY === true, env: process.env }));
}

/**
 * Break a sentence to fit a terminal, at a word boundary.
 *
 * WRITTEN BECAUSE THE LONG LINES KEPT COMING BACK. The #209 warning ran to 110 characters on
 * its first draft and needed a test pinning it to 80; the credential diagnosis then arrived at
 * 155 because its longest part is interpolated — `browserCaveat`'s text — so no amount of care
 * in the template can bound it. A message that wraps mid-word in the terminal it is meant to be
 * read in is a message that gets skipped, which is the whole reason any of this is written out.
 *
 * Never breaks a word: an over-long token (a path, a URL) gets its own line, too long, rather
 * than being cut in half where it cannot be copied.
 */
export function wrap(text: string, width = 76, indent = "  "): readonly string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line === "") { line = word; continue; }
    if (`${line} ${word}`.length + indent.length <= width) { line = `${line} ${word}`; continue; }
    out.push(indent + line);
    line = word;
  }
  if (line !== "") out.push(indent + line);
  return out;
}

/** Two spaces: everything gov prints inside a run is indented under its step banner. */
const PAD = "  ";

export function reporter(color: boolean): Reporter {
  return {
    phase: (title) => ["", paint(title, "head", color), ""],
    step: (text) => `${PAD}\u2192 ${text}`,
    ok: (text) => `${PAD}${paint("\u2713", "mark", color)} ${text}`,
    fail: (text) => `${PAD}${paint("\u2717", "red", color)} ${text}`,
    warn: (text) => `${PAD}${paint("!", "mark", color)} ${text}`,
    complete: (text) => ["", `${paint(text, "head", color)} ${paint("\u2713", "mark", color)}`, ""],
    act: (text) => actLine(`${PAD}${text}`, color),
  };
}
