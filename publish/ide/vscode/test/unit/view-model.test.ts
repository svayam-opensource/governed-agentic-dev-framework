// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import type { Outcome, StatusAnswer } from "../../src/core/contract";
import { installCommand } from "../../src/core/install";
import { problemRows, projectViews, statusRows } from "../../src/core/view-model";

const status = (over: Partial<StatusAnswer> = {}): Outcome<StatusAnswer> => ({
  kind: "ok",
  value: {
    gov: { version: "1.40.0" }, user: { login: "dev" }, org: { name: "Acme", githubOrg: "acme", workspace: "/home/dev/.gov/acme" },
    ready: true, missing: [], checks: [], ...over,
  },
});

describe("view model: Status", () => {
  it("a ready machine says so, with version, user and org", () => {
    const rows = statusRows(status(), "linux");
    assert.deepEqual(rows.map((r) => [r.label, r.description ?? null]), [
      ["Ready", null], ["gov", "1.40.0"], ["GitHub", "dev"], ["Organization", "Acme"],
    ]);
    assert.ok(rows.every((r) => !r.command));
  });

  it("each missing step is a row whose button runs gov's own command", () => {
    const rows = statusRows(status({
      ready: false, user: null,
      missing: [
        { id: "gh auth", what: "Sign in to GitHub", command: "gh auth login --web" },
        { id: "manual", what: "Restart your shell", command: null },
      ],
    }), "linux");
    assert.equal(rows[0]!.label, "2 setup steps missing");
    assert.equal(rows.find((r) => r.label === "Sign in to GitHub")?.command, "gh auth login --web");
    assert.equal(rows.find((r) => r.label === "Restart your shell")?.command, undefined);
    assert.equal(rows.find((r) => r.label === "GitHub")?.description, "not signed in");
  });

  it("gov missing: the official installer for the platform", () => {
    const [row] = statusRows({ kind: "gov-missing" }, "darwin");
    assert.equal(row!.command, "curl -fsSL https://gov.svayamtech.com/install.sh -o install.sh && bash install.sh");
    assert.equal(installCommand("win32"), 'powershell -NoProfile -Command "irm https://gov.svayamtech.com/install.ps1 | iex"');
  });

  it("no org: run gov once in a terminal", () => {
    const [row] = problemRows({ kind: "error", exit: 1, extra: {}, error: { code: "no-org", message: "No organization", fix: "gov" } }, "linux");
    assert.equal(row!.label, "Set up your organization");
    assert.equal(row!.command, "gov");
  });

  it("contract mismatch says which side to upgrade", () => {
    assert.equal(problemRows({ kind: "contract-mismatch", got: 2, upgrade: "plugin", detail: "" }, "linux")[0]!.label, "Update the Governed extension");
    const gov = problemRows({ kind: "contract-mismatch", got: null, upgrade: "gov", detail: "" }, "linux")[0]!;
    assert.equal(gov.label, "Upgrade gov");
    assert.equal(gov.command, "gov upgrade");
  });
});

describe("view model: Projects", () => {
  it("started projects offer Join, the rest offer Start, and each says where it stands", () => {
    const views = projectViews({
      org: "acme",
      projects: [
        { id: "PRJ-1-a", boardNumber: 1, title: "A", url: "u1", started: true, status: "In progress", cloned: true, projectDir: "/w/PRJ-1-a", access: "assigned" },
        { id: "PRJ-2-b", boardNumber: 2, title: "B", url: "u2", started: false, status: "(not started)", cloned: false, projectDir: null, access: "unchecked" },
      ],
    });
    assert.deepEqual(views.map((v) => [v.id, v.contextValue, v.description]), [
      ["PRJ-1-a", "governed.project.started", "started · cloned here · assigned to you"],
      ["PRJ-2-b", "governed.project.notStarted", "not started · not cloned · access not checked"],
    ]);
  });
});
