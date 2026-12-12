// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The `gov ide` contract, version 1, as this plugin reads it (PRJ-121 F197, approved 2026-12-02).
 *
 * The shapes are gov's — publish/actions/ts/src/cli/ide-verb.ts and `gov help ide-plugins`. This file only
 * names them and decides one thing of its own: whether an answer is one this plugin can read at all.
 */
import type { RunResult } from "./runner";

/** The contract this plugin speaks. A gov answering with another number is a version mismatch. */
export const SUPPORTED_CONTRACT = 1;

export interface IdeError {
  /** Stable, kebab-case — what the plugin branches on. */
  readonly code: string;
  /** For the person. */
  readonly message: string;
  /** The exact terminal command that fixes it, when there is one. */
  readonly fix?: string;
  /** needs-seed only: the consent to show, worded by gov (the same words `gov work` asks with). Older gov: absent. */
  readonly consent?: SeedConsent;
}

export interface SeedConsent {
  readonly title: string;
  readonly text: string;
  readonly confirm: string;
}

/** gov's consent, if it sent a whole one; a partial or malformed one is ignored (the plugin's fallback is used). */
function readConsent(v: unknown): SeedConsent | undefined {
  if (!v || typeof v !== "object") return undefined;
  const c = v as Record<string, unknown>;
  const ok = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
  return ok(c.title) && ok(c.text) && ok(c.confirm) ? { title: c.title, text: c.text, confirm: c.confirm } : undefined;
}

export interface MissingStep {
  readonly id: string;
  readonly what: string;
  /** The terminal command that fixes it; null for a step only a person can do by hand. */
  readonly command: string | null;
  readonly why?: string;
}

export interface StatusAnswer {
  readonly gov: { readonly version: string };
  readonly user: { readonly login: string } | null;
  readonly org: { readonly name: string | null; readonly githubOrg: string; readonly workspace: string } | null;
  readonly ready: boolean;
  readonly missing: readonly MissingStep[];
  readonly checks: readonly { readonly name: string; readonly status: string; readonly detail: string }[];
}

export type Access = "assigned" | "write" | "none" | "unchecked";

export interface ProjectRow {
  readonly id: string;
  readonly boardNumber: number;
  readonly title: string;
  readonly url: string;
  readonly started: boolean;
  readonly status: string;
  readonly cloned: boolean;
  readonly projectDir: string | null;
  readonly access: Access;
}

export interface ProjectsAnswer {
  readonly org: string;
  readonly projects: readonly ProjectRow[];
}

export interface OpenAnswer {
  readonly project: string;
  readonly projectDir: string;
  readonly setUp: string;
  /** null: gov had no default to take, and the plugin asks the person. */
  readonly agent: { readonly id: string; readonly tool: string; readonly source: string } | null;
  readonly kickoffPrompt: string;
}

export interface AgentVariant {
  readonly kind: "cli" | "editor" | "extension" | string;
  readonly label: string;
  readonly cmd?: string;
  readonly extensionId?: string;
  readonly hosts?: readonly string[];
  /** The sign-in command, as one string. */
  readonly login?: string;
  readonly installed: boolean;
  readonly host: string | null;
}

export interface AgentRow {
  readonly id: string;
  readonly tool: string;
  readonly vendor?: string;
  readonly default: boolean;
  readonly runnable: boolean;
  readonly harnessFile: string | null;
  readonly variants: readonly AgentVariant[];
}

export interface AgentsAnswer {
  readonly source: string;
  readonly default: string | null;
  readonly agents: readonly AgentRow[];
  readonly unknown: readonly string[];
}

/** Every way a call can end, as the plugin sees it. */
export type Outcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  /** gov answered, and the answer is an error in the contract's own shape. */
  | { readonly kind: "error"; readonly error: IdeError; readonly exit: number | null; readonly extra: Readonly<Record<string, unknown>> }
  /** No gov to run. */
  | { readonly kind: "gov-missing" }
  /** gov answered in a contract this plugin does not speak. `upgrade` says which side is behind. */
  | { readonly kind: "contract-mismatch"; readonly got: number | null; readonly upgrade: "plugin" | "gov"; readonly detail: string };

/** The one JSON line on stdout. Anything else there is not the contract. */
function lastJsonLine(stdout: string): Record<string, unknown> | null {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{"));
  const line = lines[lines.length - 1];
  if (!line) return null;
  try {
    const v: unknown = JSON.parse(line);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Read one `gov ide` answer.
 *
 * NO JSON AT ALL means a gov from before the contract existed (`gov ide` is an unknown verb there), so the
 * advice is to upgrade gov. A contract number above ours means gov is newer than this plugin; below, older.
 */
export function readAnswer<T>(r: RunResult): Outcome<T> {
  if (r.notFound) return { kind: "gov-missing" };
  const json = lastJsonLine(r.stdout);
  const firstLine = (r.stderr || r.stdout).split(/\r?\n/).find((l) => l.trim())?.trim() ?? "";
  if (!json) {
    return { kind: "contract-mismatch", got: null, upgrade: "gov", detail: firstLine || `gov exited ${r.code ?? "abnormally"} without an answer` };
  }
  const c = json.contract;
  if (c !== SUPPORTED_CONTRACT) {
    const got = typeof c === "number" ? c : null;
    return { kind: "contract-mismatch", got, upgrade: got !== null && got > SUPPORTED_CONTRACT ? "plugin" : "gov", detail: `contract ${String(c)}` };
  }
  if (json.ok === false) {
    const e = (json.error ?? {}) as Partial<Record<keyof IdeError, unknown>>;
    const consent = readConsent(e.consent);
    const { contract: _c, ok: _o, error: _e, ...extra } = json;
    return {
      kind: "error",
      error: { code: String(e.code ?? "unknown"), message: String(e.message ?? "gov reported an error."), ...(e.fix ? { fix: String(e.fix) } : {}), ...(consent ? { consent } : {}) },
      exit: r.code,
      extra,
    };
  }
  const { contract: _c, ok: _o, ...value } = json;
  return { kind: "ok", value: value as T };
}

/** What a contract mismatch means for the person, in one sentence. */
export function mismatchMessage(o: Extract<Outcome<unknown>, { kind: "contract-mismatch" }>): string {
  return o.upgrade === "plugin"
    ? `gov speaks IDE contract ${o.got}, and this Governed extension knows only contract ${SUPPORTED_CONTRACT}. Update the Governed extension.`
    : o.got === null
      ? `gov did not answer in the IDE contract (${o.detail}). It is probably older than this extension: upgrade gov.`
      : `gov speaks IDE contract ${o.got}, older than the contract ${SUPPORTED_CONTRACT} this extension needs. Upgrade gov.`;
}
