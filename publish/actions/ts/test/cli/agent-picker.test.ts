// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * EVERY APPROVED AGENT IS A CHOICE (Policy Owner, 2026-10-08).
 *
 * svm-geneva approved three agents; only IBM Bob was installed in the container, and `gov work` said "Using IBM Bob
 * — the only approved agent installed here" and launched it with no choice. Approved-but-not-installed is not
 * "not an option": it is an option that costs an install, and the person decides whether to pay it.
 */
import { expect } from "chai";
import { pickerRows, pickerDefault, pickerLines, pickerPrompt, resolvePickerAnswer, lastWay, needsWayQuestion, onlyWay, wayDefault, wayLines, wayPrompt, resolveWayAnswer } from "../../src/cli/agent-picker.js";
import { vscodeCli, waysOf, agentIdOfKind } from "../../src/cli/agent-ways.js";
import { realTerminalFor } from "../../src/cli/real-tty.js";
import { AGENT_CATALOG, agentStatuses } from "../../src/cli/agent-catalog.js";

const GENEVA = [{ id: "ibm-bob", default: true }, { id: "openai-codex" }, { id: "claude-code" }];
const onlyBob = agentStatuses(AGENT_CATALOG, (c) => c === "bob", {});

describe("the agent picker — every approved agent, installed or not", () => {
  it("renders the Geneva case exactly: three rows, display names, what each costs", () => {
    const rows = pickerRows(GENEVA, onlyBob, null);
    const lines = pickerLines(rows, "PRJ-31 (approved by Geneva ERS)");
    expect(lines).to.deep.equal([
      "  Agent for PRJ-31 (approved by Geneva ERS):",
      "    1) IBM Bob        installed · organization default",
      "    2) OpenAI Codex   not installed — choose it to install now",
      "    3) Claude Code    not installed — choose it to install now",
    ]);
    expect(pickerPrompt(rows, pickerDefault(rows, null, "ibm-bob"))).to.equal("  Choose [1/2/3] (Enter = 1, IBM Bob) : ");
  });

  // Policy Owner, 2026-10-12: Enter is the agent used last time on this project, else the org default.
  it("Enter is the agent used last time on the project when it is installed, else the org default", () => {
    const both = agentStatuses(AGENT_CATALOG, (c) => c === "bob" || c === "claude", {});
    const rows = pickerRows(GENEVA, both, "claude-code");
    expect(pickerDefault(rows, "claude-code", "ibm-bob")).to.equal(2);
    expect(pickerDefault(rows, null, "ibm-bob"), "seeding from scratch: the org default").to.equal(0);
    expect(pickerLines(rows, "x")[3]).to.contain("used last time");
  });

  it("last time's agent no longer installed is not Enter — the org default is", () => {
    const rows = pickerRows(GENEVA, onlyBob, "claude-code");
    expect(pickerDefault(rows, "claude-code", "ibm-bob")).to.equal(0);
  });

  it("last time's agent the org no longer approves is not Enter — the org default is", () => {
    const rows = pickerRows(GENEVA, onlyBob, "cursor");
    expect(pickerDefault(rows, "cursor", "ibm-bob")).to.equal(0);
  });

  it("last time's Cursor editor is remembered apart from the Cursor CLI — one Cursor row, the editor is its way (F232)", () => {
    const tools = (c: string) => c === "cursor-agent" || c === "cursor";
    const cur = agentStatuses(AGENT_CATALOG, tools, {});
    const rows = pickerRows([{ id: "cursor", default: true }, { id: "claude-code" }], cur, "cursor-gui", [], { hasTool: tools, vscode: { cli: null } });
    expect(rows.map((r) => r.launch)).to.deep.equal(["cursor", "claude-code"]);
    expect(pickerDefault(rows, "cursor-gui", "cursor")).to.equal(0);
    const last = lastWay(rows, "cursor-gui");
    expect(last?.way.kind).to.equal("cursor-gui");
    expect(pickerPrompt(rows, 0, last)).to.equal("  Choose [1/2] (Enter = 1, Cursor, the Cursor editor — as last time) : ");
  });

  it("no default at all: Enter chooses nothing, and the prompt does not pretend otherwise", () => {
    const rows = pickerRows([{ id: "openai-codex" }, { id: "claude-code" }], onlyBob, null);
    const def = pickerDefault(rows, null, null);
    expect(def).to.equal(null);
    expect(pickerPrompt(rows, def)).to.equal("  Choose [1/2] : ");
    expect(resolvePickerAnswer("", rows, def)).to.equal(null);
  });

  it("an excluded agent (one that just failed on its account) is left out", () => {
    const rows = pickerRows(GENEVA, onlyBob, null, ["ibm-bob"]);
    expect(rows.map((r) => r.id)).to.deep.equal(["openai-codex", "claude-code"]);
    expect(pickerDefault(rows, null, "ibm-bob"), "the excluded default is no longer Enter").to.equal(null);
  });

  it("reads a number, Enter, or the agent's id; anything else is not an answer", () => {
    const rows = pickerRows(GENEVA, onlyBob, null);
    expect(resolvePickerAnswer("", rows, 0)).to.equal(0);
    expect(resolvePickerAnswer("3", rows, 0)).to.equal(2);
    expect(resolvePickerAnswer("openai-codex", rows, 0)).to.equal(1);
    expect(resolvePickerAnswer("4", rows, 0)).to.equal(null);
    expect(resolvePickerAnswer("zz", rows, 0)).to.equal(null);
  });

  it("an approved agent gov cannot start is still listed, and says so", () => {
    const rows = pickerRows([{ id: "chatgpt-web" }, { id: "ibm-bob", default: true }], onlyBob, null);
    expect(rows[0]!.state).to.equal("unlaunchable");
    expect(pickerLines(rows, "x")[1]).to.contain("gov cannot start it from here");
  });
});

/**
 * TWO QUESTIONS: WHICH AGENT, THEN HOW IT RUNS (PRJ-121 F232, Policy Owner ruling 2026-12-10).
 *
 * F225 approved Claude Code, Gemini, OpenAI Codex and IBM Bob in the terminal AND in VS Code (Bob in its IDE), and
 * Cursor as its editor. The picker showed one row per agent, so none of the VS Code ways could be chosen.
 */
describe("the agent picker — how the chosen agent runs (F232)", () => {
  const claude = AGENT_CATALOG.find((a) => a.id === "claude-code")!;
  const bob = AGENT_CATALOG.find((a) => a.id === "ibm-bob")!;
  const codex = AGENT_CATALOG.find((a) => a.id === "openai-codex")!;
  const VS = { cli: "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" };

  it("Claude Code with VS Code here: in the terminal, and in VS Code — so the second question is asked", () => {
    const ways = waysOf(claude, (c) => c === "claude", VS);
    expect(ways.map((w) => [w.kind, w.label, w.state])).to.deep.equal([
      ["claude-code", "in the terminal", "installed"],
      ["claude-code@vscode", "in VS Code", "installed"],
    ]);
    expect(needsWayQuestion(ways)).to.equal(true);
    expect(wayLines("Claude Code", ways, null)).to.deep.equal([
      "  How should Claude Code run?",
      "    1) in the terminal   installed",
      "    2) in VS Code        installed",
    ]);
    expect(wayPrompt(ways, wayDefault(ways, null))).to.equal("  Choose how [1/2] (Enter = 1, in the terminal) : ");
    expect(resolveWayAnswer("2", ways, 0)).to.equal(1);
    expect(resolveWayAnswer("3", ways, 0)).to.equal(null);
  });

  it("F237: two ways, only one here (no VS Code, no Bob IDE): still asked — the missing way is shown, Enter is the one here", () => {
    const c = waysOf(claude, (x) => x === "claude", { cli: null });
    expect(needsWayQuestion(c)).to.equal(true);
    expect(onlyWay(c)).to.equal(null);
    expect(wayDefault(c, null)).to.equal(0);
    const b = waysOf(bob, (x) => x === "bob", { cli: null });
    expect(b.map((w) => [w.kind, w.state, w.cmd])).to.deep.equal([["ibm-bob", "installed", "bob"], ["ibm-bob@editor", "manual", "bob-ide"]]);
    expect(needsWayQuestion(b), "the Bob IDE is offered, with its download page").to.equal(true);
    expect(wayDefault(b, null)).to.equal(0);
  });

  it("F237: an agent with ONE way in the catalog is never asked how", () => {
    const one = [{ kind: "aider", label: "in the terminal", state: "installed" as const }];
    expect(needsWayQuestion(one)).to.equal(false);
    expect(onlyWay(one)?.kind).to.equal("aider");
  });

  it("a CLI gov can install counts as a way to take: Codex with VS Code here asks which", () => {
    const ways = waysOf(codex, () => false, VS);
    expect(ways.map((w) => w.state)).to.deep.equal(["installable", "installed"]);
    expect(needsWayQuestion(ways)).to.equal(true);
    expect(wayDefault(ways, null), "Enter is the way that is already here").to.equal(1);
  });

  it("Enter on the second question is last time's way of that agent", () => {
    const ways = waysOf(claude, (c) => c === "claude", VS);
    expect(wayDefault(ways, "claude-code@vscode")).to.equal(1);
    expect(wayLines("Claude Code", ways, "claude-code@vscode")[2]).to.contain("used last time");
  });

  it("Enter on the first question reuses last time's agent AND way — one key (condition 1)", () => {
    const tools = (c: string) => c === "claude" || c === "bob";
    const st = agentStatuses(AGENT_CATALOG, tools, {});
    const rows = pickerRows(GENEVA, st, "claude-code@vscode", [], { hasTool: tools, vscode: VS });
    const def = pickerDefault(rows, "claude-code@vscode", "ibm-bob");
    expect(def).to.equal(2);
    expect(pickerPrompt(rows, def, lastWay(rows, "claude-code@vscode"))).to.equal("  Choose [1/2/3] (Enter = 3, Claude Code in VS Code — as last time) : ");
    expect(pickerLines(rows, "x")[3]).to.contain("used last time");
  });

  it("last time's VS Code way with VS Code since removed: Enter is the org default, not a dead way", () => {
    const tools = (c: string) => c === "claude" || c === "bob";
    const rows = pickerRows(GENEVA, agentStatuses(AGENT_CATALOG, tools, {}), "claude-code@vscode", [], { hasTool: tools, vscode: { cli: null } });
    expect(lastWay(rows, "claude-code@vscode")).to.equal(null);
    expect(pickerDefault(rows, "claude-code@vscode", "ibm-bob")).to.equal(0);
  });

  it("a way's launch kind names its agent: cursor-gui → cursor, claude-code@vscode → claude-code", () => {
    expect(["cursor-gui", "claude-code@vscode", "ibm-bob@editor", "openai-codex"].map(agentIdOfKind))
      .to.deep.equal(["cursor", "claude-code", "ibm-bob", "openai-codex"]);
  });

  it("VS Code is found inside the app when `code` is not on PATH (the Policy Owner's Mac, 2026-12-10)", () => {
    const app = "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";
    expect(vscodeCli(() => false, (p) => p === app, "darwin", "/Users/x")).to.equal(app);
    expect(vscodeCli((c) => c === "code", () => false, "darwin", "/Users/x")).to.equal("code");
    expect(vscodeCli(() => false, () => false, "darwin", "/Users/x")).to.equal(null);
    expect(vscodeCli(() => false, (p) => p === app, "linux", "/home/x"), "the app path is a macOS thing").to.equal(null);
  });
});

/**
 * THE AGENT GETS THE REAL TERMINAL, NOT THE /dev/tty ALIAS (PRJ-121 F231, ruled 2026-12-10).
 *
 * The installer runs `gov < /dev/tty`; Claude Code (Bun) died with `EINVAL … kqueue` because macOS kqueue refuses the
 * alias. Measured 2026-12-10: stdin from /dev/tty has /dev/tty's own device number (33554432); the pty's is different.
 */
describe("the agent's terminal (F231)", () => {
  const ALIAS = 33554432, PTY = 268435462;
  const at = (over: Partial<Parameters<typeof realTerminalFor>[1]> = {}) => ({
    platform: "darwin" as NodeJS.Platform, rdevOf: () => ALIAS, ttyAliasRdev: () => ALIAS, ttyName: () => "ttys006", open: () => 42, ...over,
  });

  it("stdin is the /dev/tty alias on macOS: the real device is opened for the agent", () => {
    const opened: string[] = [];
    expect(realTerminalFor(0, at({ open: (p) => { opened.push(p); return 42; } }))).to.deep.equal({ fd: 42, path: "/dev/ttys006" });
    expect(opened).to.deep.equal(["/dev/ttys006"]);
  });

  it("stdin is already the device (gov work from a shell): nothing changes", () => {
    expect(realTerminalFor(0, at({ rdevOf: () => PTY }))).to.equal(null);
  });

  it("not macOS, no terminal name, or a name that is not a tty: nothing changes", () => {
    expect(realTerminalFor(0, at({ platform: "linux" }))).to.equal(null);
    expect(realTerminalFor(0, at({ ttyName: () => "??" }))).to.equal(null);
    expect(realTerminalFor(0, at({ ttyName: () => "../etc/passwd" }))).to.equal(null);
    expect(realTerminalFor(0, at({ open: () => { throw new Error("EACCES"); } })), "unopenable: launch as before").to.equal(null);
  });
});
