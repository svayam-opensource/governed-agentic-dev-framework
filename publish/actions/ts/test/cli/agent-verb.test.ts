// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** `gov agent` — report, and the install plan (#196). */
import { AGENT_CATALOG } from "../../src/cli/agent-catalog.js";
import { expect } from "chai";
import { agentReport, formatAgentReport, planAgentInstall } from "../../src/cli/agent-verb.js";

const has = (...cmds: string[]) => (c: string) => cmds.includes(c);

describe("gov-work — gov agent reports (#196)", () => {
  it("shows the org's list, marks the default, and says what is runnable", () => {
    const r = agentReport({
      approved: [{ id: "claude-code", default: true }, { id: "cursor" }],
      hasTool: has("claude"), env: {},
    });
    const text = formatAgentReport(r).join("\n");
    expect(text).to.contain("Approved by your organization");
    expect(text).to.contain("Claude Code  (default)");
    expect(text).to.contain("in the terminal");
    expect(text, "cursor is approved and absent").to.contain("not installed");
  });

  it("says when the org has not decided, rather than showing an empty list", () => {
    const text = formatAgentReport(agentReport({ approved: null, hasTool: () => false, env: {} })).join("\n");
    expect(text).to.contain("has not approved any agents yet");
  });

  it("an EMPTY list is a decision — structure-only — and reads as a STATE, not a problem", () => {
    // Different from "no block": the organization answered, and the answer was `none`. It used to
    // print "Nothing is approved. Add one…", which reads as an oversight about an org that had
    // just decided it runs no agents.
    const r = agentReport({ approved: [], hasTool: () => false, env: {} });
    expect(r.structureOnly, "and the report says which empty this is").to.equal(true);
    expect(r.usingDefaults, "it is NOT the undecided state").to.equal(false);
    const text = formatAgentReport(r).join("\n");
    expect(text).to.contain("none authorized (structure-only)");
    expect(text, "the fixed process is what they are left with, and it is complete").to.contain("development process");
    expect(text, "and turning agents on is one named command").to.contain("gov agent approve");
    expect(text, "no scolding about an empty list").to.not.contain("Nothing is approved");
    expect(text, "and it is not reported as an undecided org").to.not.contain("has not approved any agents yet");
  });

  it("refuses an install for a structure-only org by naming the DECISION, not one missing approval", () => {
    const plan = planAgentInstall("claude-code", [], () => false);
    expect(plan.ok).to.equal(false);
    if (plan.ok) return;
    expect(plan.message).to.contain("authorizes no AI agents");
    expect(plan.message, "and the way to change it").to.contain("gov agent approve claude-code");
  });

  it("reports a missing key by its absence, never by reading one", () => {
    const without = formatAgentReport(agentReport({ approved: [{ id: "claude-code" }], hasTool: has("claude"), env: {} })).join("\n");
    const withKey = formatAgentReport(agentReport({ approved: [{ id: "claude-code" }], hasTool: has("claude"), env: { ANTHROPIC_API_KEY: "sk-x" } })).join("\n");
    expect(without).to.contain("no ANTHROPIC_API_KEY set");
    expect(withKey).to.not.contain("no ANTHROPIC_API_KEY set");
  });

  it("reports key drift without printing either copy", () => {
    const text = formatAgentReport(agentReport({
      approved: [{ id: "claude-code" }], hasTool: has("claude"),
      env: { ANTHROPIC_API_KEY: "sk-x" }, credentialDrift: () => true,
    })).join("\n");
    expect(text).to.contain("differs from the one the agent uses");
    expect(text).to.not.contain("sk-x");
  });

  it("says an extension needs a host, and that gov will not create one", () => {
    const text = formatAgentReport(agentReport({ approved: [{ id: "claude-code" }], hasTool: has("claude"), env: {} })).join("\n");
    expect(text).to.contain("gov will not install an editor");
  });

  it("flags an approved id it cannot launch anything for", () => {
    const text = formatAgentReport(agentReport({ approved: [{ id: "not-a-real-agent" }], hasTool: () => false, env: {} })).join("\n");
    expect(text).to.contain("approved but unknown to this version of gov");
  });
});

describe("gov-work — gov agent install (#196)", () => {
  it("refuses an agent the org has not approved, and says how to propose it", () => {
    const p = planAgentInstall("claude-code", [{ id: "cursor" }], () => false);
    expect(p.ok).to.equal(false);
    if (p.ok) return;
    expect(p.message).to.contain("not approved by your organization");
    expect(p.message).to.contain("gov agent approve claude-code");
  });

  // PRJ-121 F196 (Policy Owner rulings 2026-12-02): sign-in routes that work in a container — a link and a code.
  it("signs Codex and Copilot in with a device code, not a 127.0.0.1 browser callback (F196)", () => {
    const codex = planAgentInstall("openai-codex", [{ id: "openai-codex" }], () => false);
    const copilot = planAgentInstall("github-copilot", [{ id: "github-copilot" }], () => false);
    expect(codex.ok && codex.signIn).to.deep.equal(["codex", "login", "--device-auth"]);
    expect(copilot.ok && copilot.signIn).to.deep.equal(["copilot", "login", "--device-code"]);
  });

  it("Gemini signs itself in, once — gov takes no key and offers no key screen (F196, ruled 2026-12-02)", () => {
    const g = AGENT_CATALOG.find((a) => a.id === "gemini-code-assist")!;
    expect(g.credentialEnv, "no GEMINI_API_KEY capture").to.equal(undefined);
    expect(g.signsInItself).to.equal(true);
  });

  it("offers Cline a sign-in: `cline auth` (F196)", () => {
    const cline = planAgentInstall("cline", [{ id: "cline" }], () => false);
    expect(cline.ok && cline.signIn).to.deep.equal(["cline", "auth"]);
  });

  it("installs an approved npm agent", () => {
    const p = planAgentInstall("claude-code", [{ id: "claude-code" }], () => false);
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps[0]!.command).to.deep.equal(["npm", "install", "-g", "@anthropic-ai/claude-code"]);
    expect(p.signIn, "and knows how to sign in afterwards").to.deep.equal(["claude", "auth", "login"]);
  });

  it("runs a vendor script too — approval IS the trust decision", () => {
    // Gating on npm-vs-curl would be gov second-guessing a reviewed decision by the
    // Infrastructure Owner (#196, Q2).
    // On a POSIX machine: on Windows a curl|bash installer is refused with the vendor's URL (the win32 cases below).
    const p = planAgentInstall("cursor", [{ id: "cursor" }], () => false, "linux");
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    // Run as a verified download now, not `sh -c "curl | bash"` (#205) — agent-script-pin.test.ts.
    expect(p.steps.some((s) => s.script?.url === "https://cursor.com/install")).to.equal(true);
  });

  it("installs an extension into a host that exists", () => {
    const p = planAgentInstall("claude-code", [{ id: "claude-code" }], has("code"));
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps.some((s) => s.command.join(" ").includes("--install-extension anthropic.claude-code"))).to.equal(true);
  });

  it("never installs a host to satisfy an extension", () => {
    const p = planAgentInstall("claude-code", [{ id: "claude-code" }], () => false);
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps.map((s) => s.command.join(" ")).join("\n"), "no editor install").to.not.contain("--install-extension");
  });

  it("says so when there is nothing to do", () => {
    const p = planAgentInstall("claude-code", [{ id: "claude-code" }], has("claude"));
    expect(p.ok).to.equal(false);
    if (p.ok) return;
    expect(p.message).to.contain("already installed");
  });
});

describe("gov-work — gov agent install on Windows (#223, plan 04 T10)", () => {
  it("installs an npm agent with the same argv — the chokepoint resolves npm.cmd, not the planner", () => {
    const p = planAgentInstall("claude-code", [{ id: "claude-code" }], () => false, "win32");
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps[0]!.command).to.deep.equal(["npm", "install", "-g", "@anthropic-ai/claude-code"]);
  });

  it("refuses a curl | bash installer on Windows, naming where to get the agent instead", () => {
    const p = planAgentInstall("cursor", [{ id: "cursor" }], () => false, "win32");
    expect(p.ok).to.equal(false);
    if (p.ok) return;
    expect(p.message).to.contain("does not run on Windows");
    expect(p.message).to.contain("https://cursor.com/cli");
  });

  it("never plans `sh -c` on Windows", () => {
    for (const id of ["cursor", "ibm-bob"]) {
      const p = planAgentInstall(id, [{ id }], () => false, "win32");
      if (p.ok) expect(p.steps.map((s) => s.command[0])).to.not.include("sh");
    }
  });

  it("installs a pip agent as `python -m pip`, never a bare `pip` (a .exe shim that is often missing)", () => {
    const p = planAgentInstall("aider", [{ id: "aider" }], has("python"), "win32");
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps[0]!.command).to.deep.equal(["python", "-m", "pip", "install", "--user", "aider-chat"]);
  });

  it("uses the `py` launcher on Windows when `python` is absent", () => {
    const p = planAgentInstall("aider", [{ id: "aider" }], () => false, "win32");
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps[0]!.command).to.deep.equal(["py", "-m", "pip", "install", "--user", "aider-chat"]);
  });

  it("uses python3 -m pip off Windows when python3 is there", () => {
    const p = planAgentInstall("aider", [{ id: "aider" }], has("python3"), "linux");
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    expect(p.steps[0]!.command).to.deep.equal(["python3", "-m", "pip", "install", "--user", "aider-chat"]);
  });

  it("still runs the vendor script off Windows", () => {
    const p = planAgentInstall("cursor", [{ id: "cursor" }], () => false, "linux");
    expect(p.ok).to.equal(true);
    if (!p.ok) return;
    // Run as a verified download now, not `sh -c "curl | bash"` (#205) — agent-script-pin.test.ts.
    expect(p.steps.some((s) => s.script?.url === "https://cursor.com/install")).to.equal(true);
  });
});
