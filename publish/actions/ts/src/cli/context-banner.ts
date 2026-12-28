// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Context banner + prompt-on-context-CHANGE (a bail-out checkpoint against a wrong context/settings).
 *
 * The banner is SHOWN ONLY WHEN IT MATTERS (svm-prj-work#945, owner 2026-12-28): when the context FINGERPRINT
 * differs from a recently-acknowledged one and gov PROMPTS `Proceed? (y/N)` — exactly the risk moments (first
 * use here, a different project, an edited org-config, a switched user/env) — and when something is WRONG
 * (an anomaly: no workspace, org-config unreadable). An unchanged, healthy context prints nothing; three lines
 * on every command trained people to stop reading them. `gov context` prints them on demand, standing notices
 * included. Non-TTY never blocks.
 *
 * PURE (no I/O).
 *
 * NOT shared code. gov-cicd renders a byte-identical banner from its OWN copy of this module, by
 * CONVENTION rather than by import — there is no shared package and there is not going to be one
 * (ADR: no shared client core, 2026-08-10). This header used to claim a shared engine; that claim was
 * false even when gov-core existed, and acting on it is how a reader concludes there is something to
 * import. The three render lines are held identical by the golden test below/alongside; everything
 * else in the two files may differ freely and does.
 */
import { createHash } from "node:crypto";

export type ContextMode = "project" | "governed" | "none";

export interface ContextInfo {
  readonly mode: ContextMode;
  readonly projectPath?: string;
  /** The org's agent_work_root (org-config) — the parent of both project dirs and `.bases`. NOT in the
   *  fingerprint (derived from org-config, which already fingerprints via orgConfigHash). */
  readonly agentWorkRoot?: string;
  readonly govRepo?: string;
  readonly orgConfigPath?: string;
  readonly orgConfigHash?: string;
  readonly user?: string;
  readonly branch?: string;
  readonly services: Readonly<Record<string, string | undefined>>;
  /** Something is WRONG — the banner shows whenever there is one. */
  readonly anomalies: readonly string[];
  /**
   * A STANDING fact worth knowing but not news on every run (e.g. "vault not configured" in an org that has no
   * Vault). Rendered like an anomaly, but never by itself a reason to show the banner (#945).
   */
  readonly notices?: readonly string[];
}

/** The FINGERPRINT — the discriminating facts that define "am I in the right place with the right settings".
 *  A change in ANY of these re-prompts: mode · project · gov_repo · org-config PATH · org-config CONTENT ·
 *  user · target env · CLI MAJOR (a major upgrade re-confirms once). */
export function contextFingerprint(info: ContextInfo, targetEnv?: string, cliVersion?: string): string {
  const parts = [
    `mode=${info.mode}`, `project=${info.projectPath ?? ""}`, `govRepo=${info.govRepo ?? ""}`,
    `orgConfigPath=${info.orgConfigPath ?? ""}`, `orgConfigHash=${info.orgConfigHash ?? ""}`,
    `user=${info.user ?? ""}`, `env=${targetEnv ?? ""}`, `cli=${(cliVersion ?? "").split(".")[0]}`,
  ];
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** The human banner (always shown). Never prints a secret value — URLs/presence only. */
export function renderBanner(info: ContextInfo, targetEnv?: string): string[] {
  const mode = info.mode === "project" ? "PROJECT" : info.mode === "governed" ? "GOVERNED" : "NONE";
  const where = info.mode === "project" ? info.projectPath : info.govRepo;
  const svc = (k: string) => (info.services[k] ? "✓" : "·");
  const lines = [
    `gov · context: ${mode}${where ? `  (${where})` : ""}${info.user ? `   user: ${info.user}` : "   user: (not logged in)"}`,
    `  gov_repo:   ${info.govRepo ?? "(unresolved)"}${info.branch ? ` (${info.branch})` : ""}`,
    `  org_config: ${info.orgConfigPath ?? "(none)"}   vault ${svc("vault")} oidc ${svc("oidc")} jenkins ${svc("jenkins")} npm ${svc("npm")}`,
  ];
  if (targetEnv) lines.push(`  target env: ${targetEnv}`);
  for (const a of [...info.anomalies, ...(info.notices ?? [])]) lines.push(`  ⚠ ${a}`);
  return lines;
}

/**
 * WHETHER TO PRINT THE BANNER UNASKED. Two gates:
 *
 * 1. Somewhere a person can read it (sandbox finding, PRJ-121, 2026-10-07): not when stdout is not a terminal
 *    (piped, redirected, any CI step — an Actions step is never a TTY). NOT keyed on `GITHUB_ACTIONS`: the
 *    interactive journey runs IN Actions inside a real pseudo-terminal, standing in for a person, and hiding the
 *    banner there hid the very warning it was testing (a dead active org). `GOV_NO_BANNER` turns it off everywhere.
 * 2. Something to say (svm-prj-work#945, owner 2026-12-28): an anomaly. A healthy context that has not changed
 *    prints nothing — the gate prints the banner itself when it asks `Proceed?`, and `gov context` on demand.
 *
 * PURE.
 */
export function shouldShowBanner(env: Readonly<Record<string, string | undefined>>, stdoutIsTTY: boolean, info: Pick<ContextInfo, "anomalies">): boolean {
  if ("GOV_NO_BANNER" in env) return false;
  return stdoutIsTTY && info.anomalies.length > 0;
}

export interface Ack { fp: string; at: number }
const TTL_MS = 12 * 60 * 60 * 1000;
const CAP = 16;

export function isAcked(records: readonly Ack[], fp: string, now: number): boolean {
  return records.some((r) => r.fp === fp && now - r.at < TTL_MS);
}
export function recordAck(records: readonly Ack[], fp: string, now: number): Ack[] {
  const kept = records.filter((r) => r.fp !== fp && now - r.at < TTL_MS);
  return [{ fp, at: now }, ...kept].slice(0, CAP);
}
