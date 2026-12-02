// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * What the two views show, computed from gov's answers. No decisions of the plugin's own: every row is a fact
 * gov reported, and every command is one gov named.
 */
import { mismatchMessage, type Outcome, type ProjectRow, type ProjectsAnswer, type StatusAnswer } from "./contract";
import { installCommand, UPGRADE_GOV_COMMAND } from "./install";

export type RowIcon = "ok" | "warn" | "error" | "info" | "person" | "org" | "version";

export interface StatusRow {
  readonly label: string;
  readonly description?: string;
  readonly tooltip?: string;
  readonly icon: RowIcon;
  /** A terminal command the row offers to run. Present = the row is a step with a button. */
  readonly command?: string;
}

/** Rows for every outcome that is not an answer — shared by both views, so they say the same thing. */
export function problemRows(o: Exclude<Outcome<unknown>, { kind: "ok" }>, platform: NodeJS.Platform): StatusRow[] {
  switch (o.kind) {
    case "gov-missing":
      return [{
        label: "gov is not installed",
        description: "or not on your PATH",
        tooltip: "Install gov with the official installer, then refresh. Or set governed.govPath to where gov is.",
        icon: "error",
        command: installCommand(platform),
      }];
    case "contract-mismatch":
      return [{
        label: o.upgrade === "plugin" ? "Update the Governed extension" : "Upgrade gov",
        description: o.upgrade === "plugin" ? "gov is newer than this extension" : "gov is older than this extension",
        tooltip: mismatchMessage(o),
        icon: "error",
        ...(o.upgrade === "gov" ? { command: UPGRADE_GOV_COMMAND } : {}),
      }];
    case "error":
      return [{
        label: o.error.code === "no-org" ? "Set up your organization" : o.error.message,
        description: o.error.code === "no-org" ? "run gov once in a terminal" : o.error.code,
        tooltip: o.error.message,
        icon: "error",
        ...(o.error.fix ? { command: o.error.fix } : {}),
      }];
  }
}

export function statusRows(o: Outcome<StatusAnswer>, platform: NodeJS.Platform): StatusRow[] {
  if (o.kind !== "ok") return problemRows(o, platform);
  const s = o.value;
  const rows: StatusRow[] = [
    { label: s.ready ? "Ready" : `${s.missing.length || "Some"} setup step${s.missing.length === 1 ? "" : "s"} missing`, icon: s.ready ? "ok" : "warn" },
    { label: "gov", description: s.gov.version, icon: "version" },
    s.user
      ? { label: "GitHub", description: s.user.login, icon: "person" }
      : { label: "GitHub", description: "not signed in", icon: "warn" },
    s.org
      ? { label: "Organization", description: s.org.name ?? s.org.githubOrg, tooltip: s.org.workspace, icon: "org" }
      : { label: "Organization", description: "not set up on this machine", icon: "warn" },
  ];
  for (const m of s.missing) {
    rows.push({
      label: m.what,
      ...(m.command ? { description: m.command } : { description: "do this by hand" }),
      tooltip: [m.why, m.command ? `Runs in a terminal: ${m.command}` : null].filter(Boolean).join("\n"),
      icon: "warn",
      ...(m.command ? { command: m.command } : {}),
    });
  }
  for (const c of s.checks) {
    rows.push({ label: c.name, description: c.detail, icon: c.status === "fail" ? "error" : "warn" });
  }
  return rows;
}

export interface ProjectView {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly tooltip: string;
  /** `governed.project.started` shows Join; `governed.project.notStarted` shows Start. */
  readonly contextValue: "governed.project.started" | "governed.project.notStarted";
  readonly row: ProjectRow;
}

const ACCESS_WORDS: Record<string, string> = {
  assigned: "assigned to you",
  write: "you can write",
  none: "no access",
  unchecked: "access not checked",
};

export function projectViews(a: ProjectsAnswer): ProjectView[] {
  return a.projects.map((p) => ({
    id: p.id,
    label: p.title || p.id,
    description: [p.started ? "started" : "not started", p.cloned ? "cloned here" : "not cloned", ACCESS_WORDS[p.access] ?? p.access].join(" · "),
    tooltip: [`${p.id} — ${p.started ? `started (${p.status})` : "not started"}`, p.cloned ? `Cloned at ${p.projectDir}` : "Not cloned on this machine", ACCESS_WORDS[p.access] ?? p.access, p.url].join("\n"),
    contextValue: p.started ? "governed.project.started" : "governed.project.notStarted",
    row: p,
  }));
}
