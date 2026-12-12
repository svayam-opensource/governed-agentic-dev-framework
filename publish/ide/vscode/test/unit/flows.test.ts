// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import type { AgentRow } from "../../src/core/contract";
import { openProject, START_CONSENT, type FlowUi } from "../../src/core/flows";
import { GovClient } from "../../src/core/gov-client";
import { answer, failure, StubRunner } from "./stub-runner";

const opened = (agent: unknown = { id: "claude-code", tool: "Claude Code", source: "org-default" }) =>
  answer({ ok: true, project: "PRJ-4-new", projectDir: "/work/PRJ-4-new", setUp: "joined", agent, kickoffPrompt: "Run the session-start protocol." });

function ui(over: Partial<FlowUi> & { consent?: boolean } = {}): FlowUi & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async confirmStart(id, title, detail) { asked.push(`${id}|${title}|${detail}`); return over.consent ?? false; },
    async pickAgent() { return undefined; },
    progress: (_t, work) => work(),
    ...over,
  };
}

describe("flows: Join and Start", () => {
  it("a started project is joined with one call and no consent", async () => {
    const r = new StubRunner(() => opened());
    const u = ui();
    const res = await openProject(new GovClient(r), u, "PRJ-4-new");
    assert.equal(res.kind, "opened");
    assert.deepEqual(r.calls, [["gov", "ide", "open", "PRJ-4-new"]]);
    assert.deepEqual(u.asked, []);
  });

  it("needs-seed asks first; a no leaves the project alone and --seed is never passed", async () => {
    const r = new StubRunner(() => failure("needs-seed", "not started", { project: "PRJ-4-new" }));
    const u = ui({ consent: false });
    const res = await openProject(new GovClient(r), u, "PRJ-4-new");
    assert.equal(res.kind, "declined");
    assert.equal(u.asked.length, 1);
    assert.ok(r.calls.every((c) => !c.includes("--seed")));
  });

  it("shows gov's own consent words when gov sends them (F197 ruling: one wording, in gov)", async () => {
    const u = ui({ consent: false });
    const consent = { title: "Start it?", text: "gov's words for the person.", confirm: "Yes, start" };
    await openProject(new GovClient(new StubRunner(() => failure("needs-seed", "x", {}, undefined, { consent }))), u, "PRJ-4-new");
    assert.equal(u.asked[0], "PRJ-4-new|Start it?|gov's words for the person.");
  });

  it("an older gov with no consent field: the same words, from the plugin's copy", async () => {
    const u = ui({ consent: false });
    await openProject(new GovClient(new StubRunner(() => failure("needs-seed", "x"))), u, "PRJ-4-new");
    assert.equal(u.asked[0], `PRJ-4-new|Start PRJ-4-new?|${START_CONSENT.detail("PRJ-4-new")}`);
    assert.match(u.asked[0]!, /visible to your whole organization/);
  });

  it("a yes passes --seed, once", async () => {
    const r = new StubRunner((args) => args.includes("--seed") ? opened() : failure("needs-seed", "not started"));
    const res = await openProject(new GovClient(r), ui({ consent: true }), "PRJ-4-new");
    assert.equal(res.kind, "opened");
    assert.deepEqual(r.calls, [["gov", "ide", "open", "PRJ-4-new"], ["gov", "ide", "open", "PRJ-4-new", "--seed"]]);
  });

  it("no agent from gov: the person picks, and gov is told", async () => {
    const agents: AgentRow[] = [{ id: "github-copilot", tool: "GitHub Copilot", default: false, runnable: true, harnessFile: null, variants: [] }];
    const r = new StubRunner((args) =>
      args[1] === "agents" ? answer({ ok: true, source: "org", default: null, agents, unknown: [] })
        : args.some((a) => a.startsWith("--agent=")) ? opened({ id: "github-copilot", tool: "GitHub Copilot", source: "named" })
          : opened(null));
    const res = await openProject(new GovClient(r), ui({ pickAgent: async () => "github-copilot" }), "PRJ-4-new");
    assert.equal(res.kind === "opened" && res.answer.agent?.id, "github-copilot");
    assert.deepEqual(r.calls.at(-1), ["gov", "ide", "open", "PRJ-4-new", "--agent=github-copilot"]);
  });

  it("no agent and the pick cancelled: the project still opens, with no agent", async () => {
    const agents: AgentRow[] = [{ id: "aider", tool: "Aider", default: false, runnable: true, harnessFile: null, variants: [] }];
    const r = new StubRunner((args) => args[1] === "agents" ? answer({ ok: true, source: "org", default: null, agents, unknown: [] }) : opened(null));
    const res = await openProject(new GovClient(r), ui(), "PRJ-4-new");
    assert.equal(res.kind === "opened" && res.answer.agent, null);
  });

  it("any other error is handed back as it came", async () => {
    const r = new StubRunner(() => failure("no-access", "no write access", {}, "gov manage assign"));
    const res = await openProject(new GovClient(r), ui(), "PRJ-4-new");
    assert.equal(res.kind === "failed" && res.outcome.kind === "error" && res.outcome.error.code, "no-access");
  });
});
