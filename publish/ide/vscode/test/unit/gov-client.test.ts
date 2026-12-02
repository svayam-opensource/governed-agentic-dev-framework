// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import { GovClient } from "../../src/core/gov-client";
import { answer, StubRunner } from "./stub-runner";

describe("gov client: the four calls", () => {
  const ok = () => answer({ ok: true });

  it("runs gov ide <call> with the flags the contract names", async () => {
    const r = new StubRunner(ok);
    const c = new GovClient(r);
    await c.status();
    await c.projects();
    await c.projects(true);
    await c.agents();
    await c.open("PRJ-43-billing");
    await c.open("PRJ-43-billing", { seed: true, agent: "claude-code" });
    assert.deepEqual(r.calls, [
      ["gov", "ide", "status"],
      ["gov", "ide", "projects"],
      ["gov", "ide", "projects", "--check-access"],
      ["gov", "ide", "agents"],
      ["gov", "ide", "open", "PRJ-43-billing"],
      ["gov", "ide", "open", "PRJ-43-billing", "--seed", "--agent=claude-code"],
    ]);
  });

  it("never passes --seed unless asked", async () => {
    const r = new StubRunner(ok);
    await new GovClient(r).open("PRJ-1-x", { agent: "github-copilot" });
    assert.ok(!r.calls[0]!.includes("--seed"));
  });

  it("uses the configured gov executable", async () => {
    const r = new StubRunner(ok);
    await new GovClient(r, { gov: "/opt/gov/bin/gov" }).status();
    assert.equal(r.calls[0]![0], "/opt/gov/bin/gov");
  });

  it("refuses ids that are not ids before they reach a command line", () => {
    const c = new GovClient(new StubRunner(ok));
    assert.throws(() => c.open("PRJ-1; rm -rf /"));
    assert.throws(() => c.open("PRJ-1-x", { agent: "--seed" }));
  });
});
