// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The extension in a real editor, against the stub gov (test/stub/gov) on PATH. What is asserted is what the
 * person would see in the sidebar, and what gov was asked to do — above all, that --seed is never passed
 * without a yes.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as vscode from "vscode";
import type { GovernedApi } from "../../../src/extension";
import type { Node } from "../../../src/vscode/views";

const EXT_ID = "svayam-placeholder.governed";
const log = (): string[] => fs.readFileSync(process.env.GOV_STUB_LOG!, "utf8").split("\n").filter(Boolean);
const labels = (nodes: Node[]): string[] => nodes.map((n) => (n.type === "row" ? n.row.label : n.view.label));

describe("Governed in the editor, against a stub gov", () => {
  let api: GovernedApi;
  let consents: string[];

  before(async () => {
    const ext = vscode.extensions.getExtension<GovernedApi>(EXT_ID);
    assert.ok(ext, `${EXT_ID} is loaded`);
    api = await ext.activate();
  });

  beforeEach(() => {
    consents = [];
    api.setUi({
      confirmStart: async (id) => { consents.push(id); return false; },
      chooseWindow: async () => undefined,   // never reload the test window
      progress: (_t, work) => work(),
    });
  });

  it("registers its commands", async () => {
    const all = await vscode.commands.getCommands(true);
    for (const c of ["governed.refresh", "governed.join", "governed.start", "governed.runInTerminal", "governed.signInAgent", "governed.installGov"]) {
      assert.ok(all.includes(c), c);
    }
  });

  it("Status shows gov's facts and each missing step with its command", async () => {
    api.status.refresh();
    const nodes = await api.status.nodes();
    assert.deepEqual(labels(nodes).slice(0, 4), ["1 setup step missing", "gov", "GitHub", "Organization"]);
    const step = nodes.find((n) => n.type === "row" && n.row.label === "Grant gh the project scope");
    assert.equal(step?.type === "row" && step.row.command, "gh auth refresh -s project");
  });

  it("Projects shows started and not-started projects with the right action", async () => {
    api.projects.refresh();
    const nodes = await api.projects.nodes();
    assert.deepEqual(nodes.map((n) => n.type === "project" && [n.view.id, n.view.contextValue]), [
      ["PRJ-1-billing", "governed.project.started"],
      ["PRJ-2-new-thing", "governed.project.notStarted"],
    ]);
  });

  it("Start without a yes never passes --seed", async () => {
    const r = await api.open("PRJ-2-new-thing");
    assert.equal(r.kind, "declined");
    assert.deepEqual(consents, ["PRJ-2-new-thing"]);
    assert.ok(log().every((l) => !l.includes("--seed")), log().join("\n"));
  });

  it("Join on a started project asks nothing and opens it", async () => {
    const r = await api.open("PRJ-1-billing");
    assert.equal(r.kind, "opened");
    assert.deepEqual(consents, []);
    assert.equal(r.kind === "opened" && r.answer.projectDir, "/tmp/stub-work/PRJ-1-billing");
  });

  it("Start with a yes passes --seed exactly once", async () => {
    api.setUi({ confirmStart: async (id) => { consents.push(id); return true; } });
    const r = await api.open("PRJ-2-new-thing");
    assert.equal(r.kind, "opened");
    assert.deepEqual(consents, ["PRJ-2-new-thing"]);
    assert.deepEqual(log().filter((l) => l.includes("--seed")), ["gov ide open PRJ-2-new-thing --seed"]);
  });

  it("an agent with no panel opens gov work in a terminal", async () => {
    const plan = await api.launchAgent({ project: "PRJ-1-billing", projectDir: process.cwd(), kickoffPrompt: "go", agentId: "aider", agentTool: "Aider", createdAt: Date.now() });
    assert.equal(plan.kind === "terminal" && plan.command, "gov work --project=PRJ-1-billing --agent=aider");
    assert.ok(vscode.window.terminals.some((t) => t.name === "Governed: PRJ-1-billing"));
  });

  it("gov not found: the views offer the official installer", async () => {
    const cfg = vscode.workspace.getConfiguration("governed");
    await cfg.update("govPath", "/nonexistent/gov", vscode.ConfigurationTarget.Global);
    try {
      api.status.refresh();
      const [first] = await api.status.nodes();
      assert.equal(first?.type === "row" && first.row.label, "gov is not installed");
      assert.match(first?.type === "row" ? first.row.command ?? "" : "", /gov\.svayamtech\.com\/install/);
    } finally {
      await cfg.update("govPath", undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
