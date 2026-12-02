// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import { CHAT_OPEN_COMMAND, matchPending, PENDING_TTL_MS, planLaunch, type LaunchInput } from "../../src/core/agent-launch";

const base: LaunchInput = {
  project: "PRJ-4-new", projectDir: "/work/PRJ-4-new", kickoffPrompt: "Run the protocol & stop.",
  agentId: null, installedExtensions: new Set(), availableCommands: new Set(), uriScheme: "vscode",
};

describe("agent launch: which panel, or the terminal", () => {
  it("Copilot opens its chat with the prompt when the extension and the command exist", () => {
    const p = planLaunch({ ...base, agentId: "github-copilot", installedExtensions: new Set(["github.copilot-chat"]), availableCommands: new Set([CHAT_OPEN_COMMAND]) });
    assert.deepEqual(p, { kind: "command", command: CHAT_OPEN_COMMAND, args: [{ query: base.kickoffPrompt }], label: "GitHub Copilot Chat" });
  });

  it("Copilot without its extension falls back to gov work in a terminal", () => {
    const p = planLaunch({ ...base, agentId: "github-copilot", agentTool: "GitHub Copilot", availableCommands: new Set([CHAT_OPEN_COMMAND]) });
    assert.equal(p.kind, "terminal");
    if (p.kind !== "terminal") return;
    assert.equal(p.command, "gov work --project=PRJ-4-new --agent=github-copilot");
    assert.equal(p.cwd, "/work/PRJ-4-new");
    assert.match(p.reason, /not installed/);
  });

  it("Claude Code opens through its URI handler, on this editor's scheme, with the prompt encoded", () => {
    const p = planLaunch({ ...base, agentId: "claude-code", installedExtensions: new Set(["anthropic.claude-code"]), uriScheme: "cursor" });
    assert.equal(p.kind, "uri");
    if (p.kind !== "uri") return;
    assert.equal(p.uri, "cursor://anthropic.claude-code/open?prompt=Run%20the%20protocol%20%26%20stop.");
  });

  it("an agent with no panel gets gov work", () => {
    const p = planLaunch({ ...base, agentId: "aider", agentTool: "Aider" });
    assert.equal(p.kind === "terminal" && p.command, "gov work --project=PRJ-4-new --agent=aider");
    assert.match(p.kind === "terminal" ? p.reason : "", /no panel/);
  });

  it("no agent, or the shell: gov work without --agent", () => {
    for (const agentId of [null, "shell"]) {
      const p = planLaunch({ ...base, agentId });
      assert.equal(p.kind === "terminal" && p.command, "gov work --project=PRJ-4-new");
    }
  });
});

describe("agent launch: the hand-off across a window reload", () => {
  const pending = { project: "PRJ-4-new", projectDir: "/work/PRJ-4-new", kickoffPrompt: "go", agentId: "claude-code", createdAt: 1_000 };

  it("is taken by the window opened on the project folder", () => {
    assert.equal(matchPending(pending, ["/other", "/work/PRJ-4-new/"], 2_000, "linux"), pending);
  });

  it("is not taken by any other window", () => {
    assert.equal(matchPending(pending, ["/work/PRJ-4-newer"], 2_000, "linux"), null);
    assert.equal(matchPending(undefined, ["/work/PRJ-4-new"], 2_000, "linux"), null);
  });

  it("is ignored once stale", () => {
    assert.equal(matchPending(pending, ["/work/PRJ-4-new"], 1_000 + PENDING_TTL_MS + 1, "linux"), null);
  });

  it("compares paths without case where the file system does", () => {
    assert.equal(matchPending(pending, ["/Work/prj-4-new"], 2_000, "darwin"), pending);
    assert.equal(matchPending(pending, ["/Work/prj-4-new"], 2_000, "linux"), null);
  });
});
