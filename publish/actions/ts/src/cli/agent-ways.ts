// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE WAYS AN APPROVED AGENT RUNS (PRJ-121 F232, Policy Owner ruling 2026-12-10).
 *
 * The policy approves an AGENT (F225, ruled 2026-12-09: "every way an approved agent runs is allowed"), and the
 * catalog has long known each agent's ways — in the terminal, as an extension in VS Code, or as its own editor
 * (`AgentVariant`, #196 Q8). Only `gov agent` used them: `gov work` showed one row per agent plus a one-off
 * "Cursor (editor)" row, so Claude Code, Gemini and Codex in VS Code, and the Bob IDE, could not be chosen.
 *
 * A way's LAUNCH KIND is what gov launches and remembers (last-agent.ts):
 *
 *   <agent-id>            the agent's CLI, in the terminal (unchanged, so every remembered choice still reads)
 *   cursor-gui            the Cursor editor (unchanged for the same reason)
 *   <agent-id>@editor     any other agent's own editor (the Bob IDE)
 *   <agent-id>@vscode     the agent's extension, in VS Code
 *
 * Pure: the machine is injected (`hasTool`, `vscode`), so every decision is testable without a shell.
 */
import { type AgentCandidate, type AgentInstall } from "./agent-catalog.js";

/** One way to run an approved agent, against this machine. */
export interface AgentWay {
  /** What to launch, and what is remembered as last time's choice. */
  readonly kind: string;
  /** How it runs, as the second question shows it: "in the terminal", "in VS Code", "the Bob IDE". */
  readonly label: string;
  /**
   * installed     ready to start now
   * installable   gov can install it now (a CLI with an installer)
   * manual        not here, and gov does not install it — `url` says where
   */
  readonly state: "installed" | "installable" | "manual";
  readonly url?: string;
  /** For a VS Code way: the extension gov makes sure is there before opening VS Code. */
  readonly extensionId?: string;
  /** The command that shows it is here — checked again after the person installs it from `url` (F237). */
  readonly cmd?: string;
}

/** What gov knows about VS Code on this machine: its command (on PATH or inside the app), or null when absent. */
export interface VsCodeHere {
  readonly cli: string | null;
}

export const VSCODE_DOWNLOAD = "https://code.visualstudio.com/download";

/**
 * VS Code's command line, found even when `code` is not on PATH.
 *
 * Installing VS Code on macOS does not put `code` on PATH — that is a separate "Shell Command: Install 'code'
 * command in PATH" step most people never take (seen on the Policy Owner's Mac, 2026-12-10: the app installed,
 * `code` missing). The command ships inside the app bundle, so gov looks there too.
 */
export function vscodeCli(
  hasTool: (cmd: string) => boolean,
  exists: (p: string) => boolean,
  platform: NodeJS.Platform,
  home: string | undefined,
): string | null {
  if (hasTool("code")) return "code";
  if (platform !== "darwin") return null;
  const inApp = "Visual Studio Code.app/Contents/Resources/app/bin/code";
  for (const dir of ["/Applications", ...(home ? [`${home}/Applications`] : [])]) {
    const p = `${dir}/${inApp}`;
    if (exists(p)) return p;
  }
  return null;
}

/** The approved agent a launch kind belongs to: `cursor-gui` → cursor, `claude-code@vscode` → claude-code. */
export function agentIdOfKind(kind: string): string {
  if (kind === "cursor-gui") return "cursor";
  const at = kind.indexOf("@");
  return at > 0 ? kind.slice(0, at) : kind;
}

/** "@vscode" / "@editor" / "" — which way a launch kind is. `cursor-gui` is Cursor's editor. */
export function wayOfKind(kind: string): "cli" | "editor" | "vscode" {
  if (kind === "cursor-gui" || kind.endsWith("@editor")) return "editor";
  if (kind.endsWith("@vscode")) return "vscode";
  return "cli";
}

const canInstall = (i: AgentInstall | undefined): boolean => Boolean(i && (i.npm || i.script || i.pip || i.brew));

/**
 * Every way `agent` runs, in the catalog's order, as this machine has it. An agent gov cannot launch has none.
 *
 * Only VS Code hosts an extension way here: the ruling names VS Code, and Cursor — the one other host installed
 * on a machine like the Policy Owner's — is its own agent with its own approval.
 */
export function waysOf(agent: AgentCandidate, hasTool: (cmd: string) => boolean, vscode: VsCodeHere): AgentWay[] {
  if (!agent.cmd || agent.launch === "none") return [];
  const variants = agent.variants ?? [{
    kind: agent.launch === "ide" ? "editor" as const : "cli" as const,
    label: agent.launch === "ide" ? "the editor" : "in the terminal",
    cmd: agent.cmd, install: agent.install,
  }];
  const ways: AgentWay[] = [];
  for (const v of variants) {
    if (v.kind === "cli") {
      const cmd = v.cmd ?? agent.cmd;
      const install = v.install ?? agent.install;
      ways.push({
        kind: agent.id, label: v.label, cmd,
        state: hasTool(cmd) ? "installed" : canInstall(install) ? "installable" : "manual",
        ...(install?.url ? { url: install.url } : {}),
      });
    } else if (v.kind === "editor" && v.cmd) {
      ways.push({
        kind: agent.id === "cursor" ? "cursor-gui" : `${agent.id}@editor`, label: v.label, cmd: v.cmd,
        state: hasTool(v.cmd) ? "installed" : "manual",
        ...(v.install?.url ? { url: v.install.url } : {}),
      });
    } else if (v.kind === "extension" && v.extensionId && (v.hosts ?? []).includes("code")) {
      ways.push({
        kind: `${agent.id}@vscode`, label: "in VS Code",
        state: vscode.cli ? "installed" : "manual",
        extensionId: v.extensionId,
        ...(vscode.cli ? {} : { url: VSCODE_DOWNLOAD }),
      });
    }
  }
  return ways;
}

/** The ways a person can take NOW: here already, or one gov installs. A download link is shown, not counted. */
export const choosable = (ways: readonly AgentWay[]): AgentWay[] => ways.filter((w) => w.state !== "manual");

/** A way as one phrase, for "Launching …" and the Enter hint: "Claude Code in VS Code", "Cursor, the Cursor editor". */
export function wayPhrase(tool: string, way: Pick<AgentWay, "label">): string {
  return way.label.startsWith("the ") ? `${tool}, ${way.label}` : `${tool} ${way.label}`;
}
