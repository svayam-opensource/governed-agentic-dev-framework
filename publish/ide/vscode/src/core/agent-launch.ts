// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * How to put the chosen agent in front of the person once gov has set the project up.
 *
 * gov decides WHICH agent (`open` answers with it, or the person picks from `gov ide agents`). This file only
 * knows which agents' own panels an editor can open with a prompt in them, through public commands or URIs:
 *
 *   github-copilot   the chat view: `workbench.action.chat.open` with `{ query }` (VS Code's own command)
 *   claude-code      the extension's URI handler: <scheme>://anthropic.claude-code/open?prompt=…
 *
 * Each is used only when the extension is installed and (for a command) the command exists in this editor, so
 * Cursor or Windsurf without it get the fallback, not an error. Every other agent — and any agent whose panel is
 * missing — gets a terminal running `gov work`, which launches the agent with the protocol the way it always has.
 */
import path from "node:path";

export type LaunchPlan =
  | { readonly kind: "command"; readonly command: string; readonly args: readonly unknown[]; readonly label: string }
  | { readonly kind: "uri"; readonly uri: string; readonly label: string }
  | { readonly kind: "terminal"; readonly command: string; readonly cwd: string; readonly reason: string };

export interface LaunchInput {
  readonly project: string;
  readonly projectDir: string;
  readonly kickoffPrompt: string;
  /** null or "shell": no agent panel to open. */
  readonly agentId: string | null;
  readonly agentTool?: string;
  /** Installed extension ids, lower-cased. */
  readonly installedExtensions: ReadonlySet<string>;
  /** Command ids this editor has. */
  readonly availableCommands: ReadonlySet<string>;
  /** `vscode.env.uriScheme`: vscode, vscode-insiders, cursor, windsurf, … */
  readonly uriScheme: string;
}

export const CHAT_OPEN_COMMAND = "workbench.action.chat.open";

type Panel = (i: LaunchInput) => LaunchPlan | null;

const PANELS: Readonly<Record<string, Panel>> = {
  "github-copilot": (i) =>
    (i.installedExtensions.has("github.copilot-chat") || i.installedExtensions.has("github.copilot")) && i.availableCommands.has(CHAT_OPEN_COMMAND)
      ? { kind: "command", command: CHAT_OPEN_COMMAND, args: [{ query: i.kickoffPrompt }], label: "GitHub Copilot Chat" }
      : null,
  "claude-code": (i) =>
    i.installedExtensions.has("anthropic.claude-code")
      ? { kind: "uri", uri: `${i.uriScheme}://anthropic.claude-code/open?prompt=${encodeURIComponent(i.kickoffPrompt)}`, label: "Claude Code" }
      : null,
};

/** The terminal fallback: `gov work` for this project, with the agent gov chose. */
export function terminalCommand(project: string, agentId: string | null): string {
  return `gov work --project=${project}${agentId && agentId !== "shell" ? ` --agent=${agentId}` : ""}`;
}

export function planLaunch(i: LaunchInput): LaunchPlan {
  const panel = i.agentId ? PANELS[i.agentId]?.(i) ?? null : null;
  if (panel) return panel;
  const reason = !i.agentId || i.agentId === "shell"
    ? "no agent chosen"
    : PANELS[i.agentId]
      ? `${i.agentTool ?? i.agentId}'s extension is not installed in this editor`
      : `${i.agentTool ?? i.agentId} has no panel this extension can open`;
  return { kind: "terminal", command: terminalCommand(i.project, i.agentId), cwd: i.projectDir, reason };
}

// ── the hand-off across a window reload ─────────────────────────────────────────────────────────────────────
//
// Opening the project folder in THIS window restarts every extension, this one included, so the agent cannot be
// opened by the code that opened the folder. It is written down first, and the instance that wakes up in the
// project folder finishes the job. A record older than PENDING_TTL_MS is stale and ignored.

export interface PendingLaunch {
  readonly project: string;
  readonly projectDir: string;
  readonly kickoffPrompt: string;
  readonly agentId: string | null;
  readonly agentTool?: string;
  readonly createdAt: number;
}

export const PENDING_TTL_MS = 10 * 60_000;

function norm(p: string, platform: NodeJS.Platform): string {
  const r = path.resolve(p).replace(/[\\/]+$/, "");
  return platform === "linux" ? r : r.toLowerCase();
}

/** The pending launch, if this window was opened on its project folder and it is not stale. */
export function matchPending(
  pending: PendingLaunch | undefined,
  folders: readonly string[],
  now: number,
  platform: NodeJS.Platform = process.platform,
): PendingLaunch | null {
  if (!pending || now - pending.createdAt > PENDING_TTL_MS || now < pending.createdAt) return null;
  const want = norm(pending.projectDir, platform);
  return folders.some((f) => norm(f, platform) === want) ? pending : null;
}
