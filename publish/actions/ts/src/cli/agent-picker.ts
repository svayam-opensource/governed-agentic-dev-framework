// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE AGENT PICKER — every agent the organization approved, installed or not (Policy Owner, 2026-10-08).
 *
 * svm-geneva approved IBM Bob (default), OpenAI Codex and Claude Code. Only Bob was installed in the container, and
 * `gov work` printed "Using IBM Bob — the only approved agent installed here" and launched it: two approved choices
 * hidden because they cost an install. That cost is the person's to weigh, so every approved agent is listed with
 * what choosing it means, and Enter takes the default.
 *
 * THE LIST IS SHOWN ONLY WHEN THERE IS A CHOICE (Policy Owner, 2026-10-12): an organization approving more than one
 * agent. With exactly one approved and installed, work-flow.ts opens it and says so in one line. Enter is the agent
 * this person used LAST TIME on this project when resuming it, else the organization's default (seeding from
 * scratch, or the last one no longer approved or installed) — see last-agent.ts.
 *
 *     Agent for PRJ-31 (approved by Geneva ERS):
 *       1) IBM Bob        installed · organization default
 *       2) OpenAI Codex   not installed — choose it to install now
 *       3) Claude Code    not installed — choose it to install now
 *     Choose [1/2/3] (Enter = 1, IBM Bob) :
 *
 * The prompt is the setup questions' own shape (setup/interview.ts): `Choose [..] (Enter = n, name)`.
 *
 * TWO QUESTIONS, NOT ONE LONG LIST (PRJ-121 F232, Policy Owner ruling 2026-12-10): (1) which approved agent, (2) how
 * it runs — in the terminal, in VS Code, or its own editor (agent-ways.ts). Two conditions keep that from costing a
 * keystroke every day: Enter on the first question reuses last time's agent AND way in one key, and the second
 * question is skipped when only one way can be taken (installed, or one gov installs). A way gov cannot install
 * (an editor, VS Code itself) is listed in the second question with where to get it, but never counted.
 *
 *     Agent for PRJ-123 (approved by Svayam Infoware Private Limited):
 *       1) Claude Code          installed · organization default
 *       2) Cursor               installed · used last time
 *     Choose [1/2] (Enter = 2, Cursor, the Cursor editor — as last time) : 1
 *
 *     How should Claude Code run?
 *       1) in the terminal   installed
 *       2) in VS Code        installed
 *     Choose [1/2] (Enter = 1, in the terminal) :
 *
 * Pure: rows, the default, the lines and the answer. The asking, installing and launching are work-flow.ts's.
 */
import type { ApprovedAgent } from "../config/approved-agents.js";
import type { AgentStatus } from "./agent-catalog.js";
import { agentIdOfKind, choosable, waysOf, wayPhrase, type AgentWay, type VsCodeHere } from "./agent-ways.js";

export interface PickerRow {
  /** The approved id. */
  readonly id: string;
  /** The agent's CLI launch kind (its id). The way actually launched comes from `ways`, or the second question. */
  readonly launch: string;
  /** The catalog's display name. */
  readonly name: string;
  /**
   * Whether the AGENT is usable at all — the first question shows nothing finer (F232):
   * installed     at least one way is ready to start
   * installable   none is ready, and gov can install one, through the same path as `gov agent install`
   * manual        none is here, and gov has no installer for any — the vendor's page says how
   * unlaunchable  approved, but gov has no command to start (a browser tool, or an id gov does not know)
   */
  readonly state: "installed" | "installable" | "manual" | "unlaunchable";
  readonly orgDefault: boolean;
  /** The agent this person opened last time on this project (any of its ways). */
  readonly lastUsed: boolean;
  readonly url?: string;
  /** Every way it runs, as this machine has it (agent-ways.ts). */
  readonly ways: readonly AgentWay[];
}

/** The machine, for the ways: what is on PATH, and VS Code. Absent → only what `statuses` says about each CLI. */
export interface PickerHere {
  readonly hasTool: (cmd: string) => boolean;
  readonly vscode: VsCodeHere;
}

/**
 * One row per approved agent, in the organization's order, less any `exclude`d (an agent that just failed on its
 * account). `lastUsed` is the launch kind recorded for this project (`cursor-gui`, `claude-code@vscode`, …).
 */
export function pickerRows(
  approved: readonly ApprovedAgent[], statuses: readonly AgentStatus[], lastUsed: string | null,
  exclude: readonly string[] = [], here?: PickerHere,
): PickerRow[] {
  const orgDefault = approved.find((a) => a.default)?.id ?? null;
  const hasTool = here?.hasTool ?? ((cmd: string) => statuses.some((s) => s.candidate.cmd === cmd && s.installed));
  const vscode = here?.vscode ?? { cli: null };
  const lastAgent = lastUsed ? agentIdOfKind(lastUsed) : null;
  const rows: PickerRow[] = [];
  for (const a of approved) {
    if (exclude.includes(a.id)) continue;
    const c = statuses.find((x) => x.candidate.id === a.id)?.candidate;
    const ways = c ? waysOf(c, hasTool, vscode) : [];
    const state: PickerRow["state"] = !ways.length ? "unlaunchable"
      : ways.some((w) => w.state === "installed") ? "installed"
        : ways.some((w) => w.state === "installable") ? "installable"
          : "manual";
    rows.push({
      id: a.id, launch: a.id, name: c?.tool ?? a.id, state, ways,
      orgDefault: a.id === orgDefault, lastUsed: a.id === lastAgent,
      ...(c?.install?.url ? { url: c.install.url } : {}),
    });
  }
  return rows;
}

/**
 * Last time's way, when it can be launched again as it is: its agent is still listed and that very way is installed.
 * Enter on the first question then launches it directly — one key for a returning person (F232, condition 1).
 */
export function lastWay(rows: readonly PickerRow[], lastUsed: string | null): { readonly row: number; readonly way: AgentWay } | null {
  if (!lastUsed) return null;
  const row = rows.findIndex((r) => r.id === agentIdOfKind(lastUsed));
  const way = row >= 0 ? rows[row]!.ways.find((w) => w.kind === lastUsed && w.state === "installed") : undefined;
  return way ? { row, way } : null;
}

/**
 * The row Enter chooses (0-based): the agent used last time on this project, else the org default — or null, and
 * Enter is no answer. A last-used way that is no longer listed (the org withdrew the agent) or is not installed here
 * falls through to the org default.
 */
export function pickerDefault(rows: readonly PickerRow[], lastUsed: string | null, orgDefault: string | null): number | null {
  const last = lastWay(rows, lastUsed);
  if (last) return last.row;
  if (orgDefault) {
    // The org default may still need installing — Enter then offers the install, as before.
    const i = rows.findIndex((r) => r.id === orgDefault && r.state !== "unlaunchable");
    if (i >= 0) return i;
  }
  return null;
}

function headOf(state: "installed" | "installable" | "manual" | "unlaunchable", url: string | undefined): string {
  return state === "installed" ? "installed"
    : state === "installable" ? "not installed — choose it to install now"
      : state === "manual" ? `not installed — choose it to open its download page${url ? ` (${url})` : ""}`
        : "gov cannot start it from here";
}

function status(r: PickerRow): string {
  const tags = [r.lastUsed ? "used last time" : "", r.orgDefault ? "organization default" : ""].filter(Boolean);
  return [headOf(r.state, r.url), ...tags].join(" · ");
}

/** The heading and one line per row. `label` is e.g. "PRJ-31 (approved by Geneva ERS)". */
export function pickerLines(rows: readonly PickerRow[], label: string): string[] {
  const w = Math.max(...rows.map((r) => r.name.length), 0);
  return [
    `  Agent for ${label}:`,
    ...rows.map((r, i) => `    ${i + 1}) ${r.name.padEnd(w)}   ${status(r)}`),
  ];
}

/**
 * `  Choose [1/2/3] (Enter = 1, IBM Bob) : ` — the setup questions' shape. When Enter is last time's way, the hint
 * names the way too, because that is what Enter will open: `(Enter = 2, Cursor, the Cursor editor — as last time)`.
 */
export function pickerPrompt(rows: readonly PickerRow[], def: number | null, last: { readonly row: number; readonly way: AgentWay } | null = null): string {
  const nums = rows.map((_, i) => String(i + 1)).join("/");
  const enter = def === null ? ""
    : last && last.row === def && choosable(rows[def]!.ways).length > 1 ? ` (Enter = ${def + 1}, ${wayPhrase(rows[def]!.name, last.way)} — as last time)`
      : ` (Enter = ${def + 1}, ${rows[def]!.name})`;
  return `  Choose [${nums}]${enter} : `;
}

/** A number, Enter (the default), or an agent's id → the row (0-based); anything else → null. */
export function resolvePickerAnswer(raw: string, rows: readonly PickerRow[], def: number | null): number | null {
  const a = raw.trim();
  if (a === "") return def;
  if (/^\d+$/.test(a)) {
    const n = Number(a);
    return n >= 1 && n <= rows.length ? n - 1 : null;
  }
  const i = rows.findIndex((r) => r.launch === a.toLowerCase() || r.id === a.toLowerCase());
  return i >= 0 ? i : null;
}

// ── the second question: how it runs ─────────────────────────────────────────────────────────────────────

/**
 * Whether to ask how it runs: whenever the agent has more than one way, installed or not (F237, Policy Owner ruling
 * 2026-12-11 — replaces F232 condition 2, which asked only when more than one could be taken NOW, so a person without
 * the Bob IDE never learned it existed). Each way shows its state; one not here is installed or its download page
 * opened, with a yes.
 */
export const needsWayQuestion = (ways: readonly AgentWay[]): boolean => ways.length > 1;

/** The way used without asking: the agent's only way. */
export const onlyWay = (ways: readonly AgentWay[]): AgentWay | null => (ways.length === 1 ? ways[0]! : null);

/** Enter on the second question: last time's way of this agent if it can be taken, else the first installed one. */
export function wayDefault(ways: readonly AgentWay[], lastUsed: string | null): number | null {
  const last = ways.findIndex((w) => w.kind === lastUsed && w.state !== "manual");
  if (last >= 0) return last;
  const inst = ways.findIndex((w) => w.state === "installed");
  if (inst >= 0) return inst;
  const any = ways.findIndex((w) => w.state !== "manual");
  return any >= 0 ? any : null;
}

/** `  How should Claude Code run?` and one line per way. */
export function wayLines(tool: string, ways: readonly AgentWay[], lastUsed: string | null): string[] {
  const w = Math.max(...ways.map((x) => x.label.length), 0);
  return [
    `  How should ${tool} run?`,
    ...ways.map((x, i) => `    ${i + 1}) ${x.label.padEnd(w)}   ${[headOf(x.state, x.url), x.kind === lastUsed ? "used last time" : ""].filter(Boolean).join(" · ")}`),
  ];
}

/**
 * `  Choose how [1/2] (Enter = 1, in the terminal) : ` — "how", so it never reads as the agent question again (F237:
 * it now shows whenever an agent has two ways, right after the agent question).
 */
export function wayPrompt(ways: readonly AgentWay[], def: number | null): string {
  const nums = ways.map((_, i) => String(i + 1)).join("/");
  return `  Choose how [${nums}]${def === null ? "" : ` (Enter = ${def + 1}, ${ways[def]!.label})`} : `;
}

/** A number or Enter → the way (0-based); anything else → null. */
export function resolveWayAnswer(raw: string, ways: readonly AgentWay[], def: number | null): number | null {
  const a = raw.trim();
  if (a === "") return def;
  if (!/^\d+$/.test(a)) return null;
  const n = Number(a);
  return n >= 1 && n <= ways.length ? n - 1 : null;
}
