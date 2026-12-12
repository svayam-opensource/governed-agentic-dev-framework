// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import { expect } from "chai";
import { harnessAtDefault } from "../helpers/harness-at-default.js";
import { unstartedPage, myProjects, seedableBoards, workspaceState, NOT_STARTED, runWorkFlow, agentLaunchSpec, agentKindFromFlag, sessionStartPrompt, ensureRootProtocol, startSession, projectFromPath, matchProjects, resolveAgent, unauthorizedAgentLines, machineLabel, type WorkFlowDeps } from "../../src/cli/work-flow.js";
import { harnessFileFor } from "../../src/cli/agent-catalog.js";
import { AGENT_CATALOG } from "../../src/cli/agent-catalog.js";
import type { Projects } from "../../src/lifecycle/project-list.js";
import type { AnchorCreator, AnchorInfo } from "../../src/lifecycle/anchor.js";
import type { Fs } from "../../src/lifecycle/fs-io.js";
import { px, pxAbs, pxAll, pxDeep } from "../helpers/paths.js";

const projects = (boards: Array<{ number: number; title: string; closed?: boolean }>): Projects => ({
  listBoards: () => boards.map((b) => ({ number: b.number, title: b.title, url: `https://github.com/orgs/Acme/projects/${b.number}`, closed: b.closed ?? false })),
});
const anchorFor = (byNum: Record<number, string[]>): AnchorCreator => ({
  createAnchorIssue: () => null, setState: () => true, setAssignee: () => true,
  find: (ref) => (byNum[ref.number] ? ({ url: `u#1`, number: 1, labels: [], assignees: byNum[ref.number] } as AnchorInfo) : null),
});
const fsWith = (paths: string[]): Fs => ({ pathExists: (p) => paths.some((x) => x === px(p) || x.startsWith(px(p) + "/")), readFile: () => null, writeFile() {}, mkdirp() {}, rm() {}, readdir: () => [] });

function deps(over: Partial<WorkFlowDeps> = {}): { deps: WorkFlowDeps; out: string[]; ran: string[][]; launched: Array<[string, string]> } {
  const out: string[] = []; const ran: string[][] = []; const launched: Array<[string, string]> = [];
  const base: WorkFlowDeps = {
    projects: projects([{ number: 7, title: "Alpha" }, { number: 8, title: "Beta" }]),
    anchor: anchorFor({ 7: ["rk"], 8: ["someone-else"] }),
    fs: fsWith([]),
    config: { githubOrg: "Acme", workspaceRepo: "acme-gov", agentWorkRoot: "/work" },
    me: "rk",
    canWriteBoard: () => true,
    run: (argv) => { ran.push([...argv]); return 0; },
    prompt: async () => "1",
    print: (l) => out.push(l),
    launch: async (agent, cwd) => { launched.push([agent, cwd]); return 0; },
    // A machine with the two agents this suite's tests assume. The menu now offers
    // only what is installed (#195), so "nothing installed" is its own case below
    // rather than the silent default every test inherits.
    hasTool: (cmd: string) => cmd === "claude" || cmd === "cursor-agent",
    env: {},
    ...over,
  };
  return { deps: base, out, ran, launched };
}

/**
 * A board NOBODY has seeded: no anchor issue, writable by me. The only shape `seed` is right for
 * (#198). Before the fix these tests used an ANCHORED project with no local directory, which is a
 * seeded project on a new machine — so they asserted the seed path against the case that must join.
 */
const unseededDeps = (over: Partial<WorkFlowDeps> = {}) => deps({
  projects: projects([{ number: 9, title: "Infra" }]),
  anchor: anchorFor({}),
  fs: fsWith([]),
  ...over,
});

describe("gov-work — guided Work flow", () => {
  it("myProjects = open boards where I'm an anchor assignee", () => {
    const { deps: d } = deps();
    const mine = myProjects(d);
    expect(mine.map((p) => p.boardNumber)).to.deep.equal([7]); // board 8 is someone else's
    expect(mine[0].projectId).to.match(/^PRJ-7-alpha$/);
  });

  it("seedableBoards = open boards I can WRITE but that have NO anchor yet (startable in Work, not just pickable)", () => {
    // Regression guard (2026-07-17): a freshly-created board (e.g. #106) wasn't offered in Work because it had
    // no anchor yet. Work must surface writable, un-seeded boards so they can be started.
    const { deps: d } = deps({
      projects: projects([{ number: 7, title: "Alpha" }, { number: 9, title: "Infra" }, { number: 10, title: "Locked" }]),
      anchor: anchorFor({ 7: ["rk"] }),   // 7 is already seeded; 9 + 10 are un-anchored
      canWriteBoard: (n) => n !== 10,     // I can't seed 10
    });
    expect(seedableBoards(d).map((p) => p.boardNumber)).to.deep.equal([9]);   // 7 anchored (myProjects), 10 not writable
    expect(seedableBoards(d)[0].status).to.equal(NOT_STARTED);
  });

  it("workspaceState: not-seeded → not-cloned → ready", () => {
    const p = { boardNumber: 7, title: "Alpha", url: "u", status: NOT_STARTED, projectId: "PRJ-7-alpha" };
    expect(workspaceState({ ...deps().deps, fs: fsWith([]) }, p)).to.equal("not-seeded");
    expect(workspaceState({ ...deps().deps, fs: fsWith(["/work/PRJ-7-alpha"]) }, p)).to.equal("not-cloned");
    expect(workspaceState({ ...deps().deps, fs: fsWith(["/work/PRJ-7-alpha/acme-gov/.git"]) }, p)).to.equal("ready");
  });

  it("a seeded project this machine has never opened is NOT-CLONED, not un-seeded (#198)", () => {
    // The whole defect in one assertion. A missing local directory used to mean "nobody has ever
    // started this", so a fresh machine sent every one of an org's projects to `seed` — which then
    // found the pushed branch and the home stub, the evidence the seed SUCCEEDED, and called them
    // "leftover state from a previous failed run".
    const seeded = { boardNumber: 7, title: "Alpha", url: "u", status: "active", projectId: "PRJ-7-alpha" };
    expect(workspaceState({ ...deps().deps, fs: fsWith([]) }, seeded)).to.equal("not-cloned");

    // Every anchored status, not just "active": paused and completed projects exist on GitHub too.
    for (const status of ["paused", "completed", "cancelled"]) {
      expect(workspaceState({ ...deps().deps, fs: fsWith([]) }, { ...seeded, status }), status).to.equal("not-cloned");
    }
  });

  it("picks my project, JOINS it when this machine has not cloned it, then LAUNCHES the chosen agent in <project>", async () => {
    // PRJ-7 has an anchor, so it is seeded — the missing directory means it is not cloned HERE (#198).
    const { deps: d, out, ran, launched } = deps({ prompt: async () => "1" });   // project 1, then agent 1 (Claude)
    const code = await runWorkFlow(d);
    // THE WHOLE ARGV (#206). It asserted only position 0, so `join` being handed a project id
    // where a board URL is required passed here and failed on a container: "Not a GitHub
    // Project URL: PRJ-5-…". An argument list checked at position 0 is half a test.
    expect(ran[0]).to.deep.equal(["join", "https://github.com/orgs/Acme/projects/7"]);
    expect(out.join("\n")).to.match(/is ready at/);
    expect(launched.map(([a, c]) => [a, px(c)])).to.deep.equal([["claude-code", "/work/PRJ-7-alpha"]]);   // launch-in-<project> (NOT the workspace subdir)
    expect(code).to.equal(0);
  });

  it("a board with no anchor is SEEDED — that is the case seed exists for", async () => {
    const { deps: d, ran, launched } = unseededDeps({ prompt: async () => "1" });
    expect(await runWorkFlow(d)).to.equal(0);
    expect(ran[0], "the board URL, and me as the assignee").to.deep.equal(["seed", "https://github.com/orgs/Acme/projects/9", "rk"]);
    expect(launched.map(([a, c]) => [a, px(c)])).to.deep.equal([["claude-code", "/work/PRJ-9-infra"]]);
  });

  describe("F135 — seeded means the project BRANCH is on the remote, not just an anchor", () => {
    const anchored = { boardNumber: 7, title: "Alpha", url: "u", status: "active", projectId: "PRJ-7-alpha" };

    it("workspaceState: anchored + no remote branch → not-seeded; + branch → not-cloned; unanswerable → branch-unknown", () => {
      const asked: string[] = [];
      const on = (v: boolean | null) => (b: string) => { asked.push(b); return v; };
      expect(workspaceState({ ...deps().deps, projectBranchOnRemote: on(false) }, anchored)).to.equal("not-seeded");
      expect(workspaceState({ ...deps().deps, projectBranchOnRemote: on(true) }, anchored)).to.equal("not-cloned");
      expect(workspaceState({ ...deps().deps, projectBranchOnRemote: on(null) }, anchored)).to.equal("branch-unknown");
      expect(asked).to.deep.equal(["BRNCH-7-alpha", "BRNCH-7-alpha", "BRNCH-7-alpha"]);
    });

    it("never asks for a project cloned here, nor for one with no anchor (#198 stands: the filesystem never decides existence)", () => {
      let asked = 0;
      const probe = () => { asked++; return false; };
      expect(workspaceState({ ...deps().deps, fs: fsWith(["/work/PRJ-7-alpha/acme-gov/.git"]), projectBranchOnRemote: probe }, anchored)).to.equal("ready");
      expect(workspaceState({ ...deps().deps, projectBranchOnRemote: probe }, { ...anchored, status: NOT_STARTED })).to.equal("not-seeded");
      expect(asked).to.equal(0);
    });

    it("anchored but never pushed → the flow SEEDS (seed reuses the anchor), it does not join", async () => {
      const { deps: d, ran } = deps({ prompt: async () => "1", projectBranchOnRemote: () => false });
      expect(await runWorkFlow(d)).to.equal(0);
      expect(ran[0]).to.deep.equal(["seed", "https://github.com/orgs/Acme/projects/7", "rk"]);
      expect(ran.some((a) => a[0] === "join")).to.equal(false);
    });

    it("anchored and pushed → the flow JOINS", async () => {
      const { deps: d, ran } = deps({ prompt: async () => "1", projectBranchOnRemote: () => true });
      expect(await runWorkFlow(d)).to.equal(0);
      expect(ran[0]).to.deep.equal(["join", "https://github.com/orgs/Acme/projects/7"]);
    });

    it("the remote cannot be asked → says so and stops; neither seed nor join runs", async () => {
      const { deps: d, ran, out, launched } = deps({ prompt: async () => "1", projectBranchOnRemote: () => null });
      expect(await runWorkFlow(d)).to.equal(1);
      expect(ran).to.deep.equal([]);
      expect(launched).to.deep.equal([]);
      expect(out.join("\n")).to.match(/could not check whether 'PRJ-7-alpha' has been seeded/).and.match(/BRNCH-7-alpha/);
    });
  });

  it("agent picker '0) later' → no launch, prints the manual command", async () => {
    let calls = 0;
    const { deps: d, out, launched } = deps({ prompt: async () => (++calls === 1 ? "1" : "0") });   // project 1, then 'later'
    await runWorkFlow(d);
    expect(launched).to.deep.equal([]);
    expect(out.join("\n")).to.match(/Later:.*cd/);
  });

  it("lists newest board first + paginates, probing access ONLY for the visible page (no long wait)", async () => {
    const boards = Array.from({ length: 20 }, (_, i) => ({ number: i + 1, title: `P${i + 1}` }));   // 1..20, all un-anchored
    const probed: number[] = [];
    const { deps: d, out } = deps({
      projects: projects(boards), anchor: anchorFor({}),
      canWriteBoard: (n) => { probed.push(n); return true; },
      prompt: async () => "0",   // back after page 1
    });
    await runWorkFlow(d);
    expect(probed.length).to.equal(15);   // only the first page probed, not all 20
    expect(probed[0]).to.equal(20);       // newest board first (sorted desc)
    expect(out.join("\n")).to.match(/m\) more/);
  });

  it("blocks when the board isn't writable by me", async () => {
    const { deps: d, out } = deps({ canWriteBoard: () => false, prompt: async () => "1" });
    expect(await runWorkFlow(d)).to.equal(1);
    expect(out.join("\n")).to.match(/write access/);
  });

  it("tells me to get assigned when I own no projects", async () => {
    const { deps: d, out } = deps({ anchor: anchorFor({ 8: ["x"] }), canWriteBoard: () => false });   // 8 is someone else's; nothing seedable
    expect(await runWorkFlow(d)).to.equal(0);
    expect(out.join("\n")).to.match(/No active or startable projects/);
  });

  it("agent picker maps every choice to the right agent, launched in <project>", async () => {
    // The numbering is derived from what is installed now (#195), so the machine has
    // to be stated: claude, cursor-agent and the cursor editor all present gives
    // 1) Claude  2) Cursor  3) Cursor editor  4) shell.
    const machine = (c: string) => ["claude", "cursor-agent", "cursor"].includes(c);
    for (const [choice, kind] of [["1", "claude-code"], ["2", "cursor"], ["3", "cursor-gui"], ["4", "shell"]] as const) {
      let calls = 0;
      const { deps: d, launched } = deps({ hasTool: machine, prompt: async () => (++calls === 1 ? "1" : choice) });
      await runWorkFlow(d);
      expect(launched.map(([a, c]) => [a, px(c)]), `choice ${choice}`).to.deep.equal([[kind, "/work/PRJ-7-alpha"]]);
    }
  });

  it("agentLaunchSpec: right binary + detached flag + inject-as-first-message (guards the launch mapping)", () => {
    expect(agentLaunchSpec("claude-code", "/p", "GO")).to.deep.equal({ cmd: "claude", args: ["GO"], detached: false, promptArgvUsed: true, promptText: "GO" });     // speak-first
    expect(agentLaunchSpec("cursor", "/p", "GO")).to.deep.equal({ cmd: "cursor-agent", args: ["GO"], detached: false, promptArgvUsed: true, promptText: "GO" });    // speak-first
    // GUI opens the dir, detached — AND carries the prompt to paste. An editor cannot take a
    // positional prompt, and giving it none meant the session-start protocol never ran at all.
    expect(agentLaunchSpec("cursor-gui", "/p", "GO")).to.deep.equal({ cmd: "cursor", args: ["/p"], detached: true, promptToPaste: "GO", promptText: "GO" });
    expect(agentLaunchSpec("shell", "/p", "GO", { SHELL: "/bin/fish" } as NodeJS.ProcessEnv)).to.deep.equal({ cmd: "/bin/fish", args: [], detached: false, promptText: "GO" });
  });

  // PRJ-121, 2026-09-22 — found on a walk as root in `docker run … bash`, where $SHELL is unset. The fallback was
  // a hardcoded /bin/zsh (macOS's), absent from every Linux image an adopter arrives on, so declining the agent
  // printed `could not launch '/bin/zsh'` and left the person with no agent AND no shell.
  it("with no $SHELL, opens a shell that is actually on the machine — never zsh by assumption", () => {
    const on = (...present: string[]) => (p: string) => present.includes(p);
    const noShell = {} as NodeJS.ProcessEnv;
    // A Rocky/Debian/Ubuntu image: bash, no zsh. (Linux, whatever this test runs on — Windows has its own rule.)
    expect(agentLaunchSpec("shell", "/p", "GO", noShell, undefined, on("/bin/bash", "/bin/sh"), "linux")!.cmd).to.equal("/bin/bash");
    // A minimal image with only POSIX sh.
    expect(agentLaunchSpec("shell", "/p", "GO", noShell, undefined, on("/bin/sh"), "linux")!.cmd).to.equal("/bin/sh");
    // zsh is never chosen on assumption, even where it exists — bash comes first when $SHELL says nothing.
    expect(agentLaunchSpec("shell", "/p", "GO", noShell, undefined, on("/bin/zsh", "/bin/bash", "/bin/sh"), "linux")!.cmd).to.equal("/bin/bash");
    // Windows: PowerShell 7 when it is on PATH, else the console's own shell.
    expect(agentLaunchSpec("shell", "/p", "GO", { ComSpec: "C:\\Windows\\system32\\cmd.exe" } as NodeJS.ProcessEnv, undefined, () => false, "win32")!.cmd).to.equal("C:\\Windows\\system32\\cmd.exe");
  });

  // PRJ-121, 2026-09-22 — `bob -p` is ONE-SHOT: on a walk it answered the protocol, printed its Task ID and exited,
  // leaving a manifest that said "Awaiting: your direction" to a shell. `bob chat --resume <id>` reopens it with
  // the history (verified on the walk). The pattern is tested against the line exactly as Bob printed it.
  it("IBM Bob: the protocol goes by -p, and the session comes back by resume, with the id Bob printed", () => {
    const spec = agentLaunchSpec("ibm-bob", "/p", "GO", { BOB_API_KEY: "k" } as NodeJS.ProcessEnv)!;
    expect(spec.args).to.deep.equal(["-p", "GO"]);
    expect(spec.resume!.argv).to.deep.equal(["chat", "--resume", "{taskId}"]);
    expect(spec.resume!.pickerArgv, "no id → Bob's own task list, never a guess").to.deep.equal(["chat", "--resume"]);
    const fromTheWalk = "Assistant Messages:      1\nTool Calls:              18\nTask ID:                 7cf32c9e9c54ac18f1519a07d741c94b\n";
    expect(spec.resume!.taskIdPattern.exec(fromTheWalk)?.[1]).to.equal("7cf32c9e9c54ac18f1519a07d741c94b");
  });

  // F196 (Policy Owner ruling 2026-12-02, "key → -p, else interactive"): bob 2.1.0's `-p` refuses without BOB_API_KEY
  // and never uses the browser sign-in — so a person who signed in through Bob's browser was asked again.
  it("IBM Bob with NO key: an interactive session with the protocol as its first message, no -p, no resume (F196)", () => {
    const spec = agentLaunchSpec("ibm-bob", "/p", "GO", {} as NodeJS.ProcessEnv)!;
    expect(spec).to.deep.equal({ cmd: "bob", args: ["GO"], detached: false, promptArgvUsed: true, promptText: "GO" });
  });

  it("IBM Bob WITH a key keeps -p and resume (F196)", () => {
    const spec = agentLaunchSpec("ibm-bob", "/p", "GO", { BOB_API_KEY: "k" } as NodeJS.ProcessEnv)!;
    expect(spec.args).to.deep.equal(["-p", "GO"]);
    expect(spec.resume, "the task comes back by resume").to.not.equal(undefined);
  });

  it("an agent whose first message does NOT end the session gets no resume step", () => {
    expect(agentLaunchSpec("claude-code", "/p", "GO")!.resume).to.equal(undefined);
  });

  it("a $SHELL that is set still wins — the person's own shell, unchanged", () => {
    expect(agentLaunchSpec("shell", "/p", "GO", { SHELL: "/usr/bin/zsh" } as NodeJS.ProcessEnv, undefined, () => false)!.cmd).to.equal("/usr/bin/zsh");
  });

  it("EVERY cli agent in the catalog launches its own binary — not a shell (#199)", () => {
    // Five of the seven used to collapse to "shell": codex, gemini, copilot, bob, aider. gov then
    // announced the agent had started, and opened a bare prompt.
    for (const a of AGENT_CATALOG.filter((c) => c.launch === "cli" && c.cmd)) {
      expect(agentLaunchSpec(a.id, "/p", "GO")?.cmd, a.id).to.equal(a.cmd);
      expect(agentLaunchSpec(a.id, "/p", "GO")?.detached, a.id).to.equal(false);
    }
    // An `ide` entry opens the directory and detaches — it cannot READ a prompt from argv, so the
    // prompt travels as `promptToPaste`. It used to travel not at all, which meant gov opened an
    // editor and the session-start protocol silently never ran (found by test/cli/agent-matrix).
    for (const a of AGENT_CATALOG.filter((c) => c.launch === "ide" && c.cmd)) {
      expect(agentLaunchSpec(a.id, "/p", "GO"), a.id)
        .to.deep.equal({ cmd: a.cmd, args: ["/p"], detached: true, promptToPaste: "GO", promptText: "GO" });
    }
  });

  it("NULL when gov cannot launch it — never a shell wearing the agent's name (#199)", () => {
    // The fallback was the defect. A result indistinguishable from success let the caller go on to
    // say the agent had started, so the substitution is gone and the caller must handle the null.
    expect(agentLaunchSpec("chatgpt-web", "/p", "GO"), "launch: none").to.equal(null);
    expect(agentLaunchSpec("no-such-agent", "/p", "GO")).to.equal(null);
  });

  it("the prompt goes where the agent takes it, or nowhere at all (#207)", () => {
    // A bare positional for everyone is what killed the bob launch: "too many arguments.
    // Expected 0 arguments but got 1", after a clean install and a "Starting it in…".
    expect(agentLaunchSpec("claude-code", "/p", "GO")).to.deep.equal({ cmd: "claude", args: ["GO"], detached: false, promptArgvUsed: true, promptText: "GO" });
    expect(agentLaunchSpec("cursor", "/p", "GO")).to.deep.equal({ cmd: "cursor-agent", args: ["GO"], detached: false, promptArgvUsed: true, promptText: "GO" });

    // bob WAS the example of "unverified, so launch bare and hand the prompt back to be pasted".
    // `bob --help` in a container on 2026-09-11: `-p, --prompt <prompt>  Prompt to send to the agent`.
    // That verified Bob ACCEPTS the flag, not what it does: a walk on 2026-09-21 showed `-p` is one-shot — it
    // answers and exits — so the spec now also carries `resume` (asserted in its own test below).
    expect(agentLaunchSpec("ibm-bob", "/p", "GO", { BOB_API_KEY: "k" } as NodeJS.ProcessEnv))
      .to.deep.include({ cmd: "bob", args: ["-p", "GO"], detached: false, promptArgvUsed: true, promptText: "GO" });

    // THE PASTE PATH IS STILL REACHABLE, and still the right answer where nobody has looked.
    // `aider` installs from PyPI, so the npm sweep that answered the others could not answer it.
    expect(agentLaunchSpec("aider", "/p", "GO"))
      .to.deep.equal({ cmd: "aider", args: [], detached: false, promptToPaste: "GO", promptText: "GO" });
  });

  it("no agent is handed an argument nobody checked it accepts (#207)", () => {
    for (const a of AGENT_CATALOG.filter((c) => c.launch === "cli" && c.cmd)) {
      const spec = agentLaunchSpec(a.id, "/p", "GO")!;
      // F196: a one-shot mode that needs a key falls back to the (also checked) interactive argv when none is set.
      if (a.oneShotNeedsCredential && a.interactivePromptArgv && a.credentialEnv && !process.env[a.credentialEnv]) {
        expect(spec.args, a.id).to.deep.equal([...a.interactivePromptArgv].map((x) => x.replaceAll("{prompt}", "GO")));
      } else if (a.promptArgv) expect(spec.args, a.id).to.deep.equal([...a.promptArgv].map((x) => x.replaceAll("{prompt}", "GO")));
      else expect(spec.args, `${a.id}: unverified, so it launches bare`).to.deep.equal([]);
    }
  });

  it("--agent takes a catalog id as well as the short aliases (#199)", () => {
    expect(agentKindFromFlag("claude"), "the alias people type").to.equal("claude-code");
    expect(agentKindFromFlag("ibm-bob"), "and the id itself").to.equal("ibm-bob");
    expect(agentKindFromFlag("shell")).to.equal("shell");
    expect(agentKindFromFlag("wibble")).to.equal(null);
    expect(agentKindFromFlag("chatgpt-web"), "governed, but nothing to run").to.equal(null);
  });

  it("sessionStartPrompt: kickoff runs session-start first + references the right workspace-relative files", () => {
    const p = sessionStartPrompt("PRJ-106-infra", "svm-prj-work");
    expect(p).to.match(/Run the session-start protocol for PRJ-106-infra now, before I send anything else/);
    expect(p).to.contain("svm-prj-work/org-config.yaml");
    expect(p).to.contain("svm-prj-work/projects/PRJ-106-infra/knowledge/todo.md");
    expect(p).to.match(/post the context manifest/);
  });

  it("ensureRootProtocol writes NO Claude special case — no @-import stub, no SessionStart hook", () => {
    // BOTH MECHANISMS REMOVED BY RULING (Policy Owner, 2026-09-11): one mechanism for all
    // agents, because a special case that makes one vendor better-governed biases the agent
    // choice at Q11 for a reason unrelated to the agent. The @-import also failed differently —
    // it resolved at READ time, so a broken workspace path gave Claude an empty context with
    // no error, where every other agent would have had the text or nothing at all.
    const writes: Array<[string, string]> = [];
    const fs = {
      ...fsWith([]),
      readFile: () => null,                                  // nothing rendered in the workspace
      writeFile: (p: string, c: string) => writes.push([p, c]),
      mkdirp: () => {},
    };
    ensureRootProtocol(fs, "/work/PRJ-9-infra", "acme-gov", harnessAtDefault(fs));
    const byPath = Object.fromEntries(writes.map(([f, c]) => [px(f), c]));
    expect(byPath["/work/PRJ-9-infra/CLAUDE.md"], "no stub written from thin air").to.equal(undefined);
    expect(byPath["/work/PRJ-9-infra/.claude/settings.json"], "no hook gov owns").to.equal(undefined);
    expect(writes, "nothing to mirror means nothing written").to.have.length(0);
  });

  it("ensureRootProtocol mirrors the FULL harness — every agent's entrypoint at <project>, not just Claude", () => {
    const writes: Array<[string, string]> = []; const dirs: string[] = [];
    const fs = {
      ...fsWith([]),
      // CLAUDE.md is in the mirrored list now — same rendered text as every other agent.
      readFile: (f: string) => (px(f).includes("/agent/harness/")
        && (f.endsWith("AGENTS.md") || f.endsWith("agent.mdc") || f.endsWith("CLAUDE.md")))
        ? `# rendered protocol (${f})` : null,   // these rendered; others absent
      writeFile: (p: string, c: string) => writes.push([p, c]),
      mkdirp: (dir: string) => dirs.push(dir),
    };
    ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs));
    const written = writes.map(([p]) => p);
    expect(pxAll(written)).to.include("/work/PRJ-9/CLAUDE.md");                 // Claude — copied, like the rest
    expect(pxAll(written)).to.include("/work/PRJ-9/AGENTS.md");                 // Codex/Cursor — copied
    expect(pxAll(written)).to.include("/work/PRJ-9/.cursor/rules/agent.mdc");   // Cursor — copied (nested)
    expect(pxAll(dirs)).to.include("/work/PRJ-9/.cursor/rules");               // mkdirp for the nested path
    expect(written).to.not.include("/work/PRJ-9/CONVENTIONS.md");        // not rendered here → skipped
  });

  it("session-start reaches Claude the same way it reaches everyone — a mirrored file and an argv", () => {
    // WAS: "root CLAUDE.md import + SessionStart hook + injected kickoff". The first two were
    // Claude-only and are gone; the third is now how EIGHT of ten agents receive the protocol,
    // read from their own --help rather than assumed.
    const w: Array<[string, string]> = []; const dirs: string[] = [];
    const fs = {
      ...fsWith([]),
      readFile: (f: string) => (px(f).includes("/agent/harness/") && f.endsWith("CLAUDE.md") ? "# rendered protocol\n" : null),
      writeFile: (p: string, c: string) => w.push([p, c]),
      mkdirp: (d: string) => dirs.push(d),
    };
    ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs));
    const byPath = Object.fromEntries(w.map(([f, c]) => [px(f), c]));
    expect(byPath["/work/PRJ-9/CLAUDE.md"], "the rendered protocol, mirrored").to.equal("# rendered protocol\n");
    expect(byPath["/work/PRJ-9/.claude/settings.json"], "and no hook").to.equal(undefined);
    expect(agentLaunchSpec("claude-code", "/work/PRJ-9", "KICK")!.args, "handed over as argv")
      .to.deep.equal(["KICK"]);
  });

  it("session-start FIRES for cursor (CLI) — injected kickoff + alwaysApply rule mirrored to root", () => {
    const w: Array<[string, string]> = [];
    const fs = { ...fsWith([]), readFile: (f: string) => (px(f).includes("/agent/harness/") && f.endsWith("agent.mdc") ? "---\nalwaysApply: true\n---\n<protocol>" : null), writeFile: (p: string, c: string) => w.push([p, c]), mkdirp: () => {} };
    ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs));
    expect(Object.fromEntries(w.map(([f, c]) => [px(f), c]))["/work/PRJ-9/.cursor/rules/agent.mdc"], "always-on rule at root").to.match(/alwaysApply: true/);
    expect(agentLaunchSpec("cursor", "/work/PRJ-9", "KICK")!.args, "speak-first").to.deep.equal(["KICK"]);
  });

  it("session-start FIRES for cursor GUI — alwaysApply rule mirrored to <project> (auto-applies; GUI opens the dir)", () => {
    const w: Array<[string, string]> = [];
    const fs = { ...fsWith([]), readFile: (f: string) => (px(f).includes("/agent/harness/") && f.endsWith("agent.mdc") ? "---\nalwaysApply: true\nglobs: [\"**/*\"]\n---\n<protocol>" : null), writeFile: (p: string, c: string) => w.push([p, c]), mkdirp: () => {} };
    ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs));
    expect(Object.fromEntries(w.map(([f, c]) => [px(f), c]))["/work/PRJ-9/.cursor/rules/agent.mdc"]).to.match(/alwaysApply: true/);
    expect(agentLaunchSpec("cursor-gui", "/work/PRJ-9", "KICK"))
      .to.deep.equal({ cmd: "cursor", args: ["/work/PRJ-9"], detached: true, promptToPaste: "KICK", promptText: "KICK" });   // cwd verbatim, prompt carried
  });
});


/**
 * `gov work` — starting a session on an existing project WITHOUT a terminal.
 *
 * The guided Work flow does this from the menu and launches an agent, but that path is gated on
 * `process.stdin.isTTY`. The kickoff prompt exists to drive an AGENT, and agents are precisely the non-TTY
 * case — so the resolution is pure and the verb prints what a script needs.
 */
describe("work — non-TTY session start", () => {
  const ROOT = "/w/projects";
  const has = (dirs: string[]) => (p: string): boolean => dirs.includes(px(p));

  it("resolves the project, its directory, and the SAME prompt the menu injects", () => {
    const s = startSession(ROOT, "gov_repo", "PRJ-43-gov", has([`${ROOT}/PRJ-43-gov`]));
    expect(px(s!.dir)).to.equal(`${ROOT}/PRJ-43-gov`);
    expect(s?.prompt).to.equal(sessionStartPrompt("PRJ-43-gov", "gov_repo"));
    // the prompt must name the four files the session-start protocol requires
    expect(s?.prompt).to.contain("gov_repo/org-config.yaml");
    expect(s?.prompt).to.contain("gov_repo/projects/PRJ-43-gov/agent.md");
    expect(s?.prompt).to.contain("framework-specification.md");
    expect(s?.prompt).to.contain("todo.md");
  });

  it("a project that is not cloned resolves to nothing — the caller says how to get it", () => {
    expect(startSession(ROOT, "gov_repo", "PRJ-99", has([]))).to.equal(undefined);
  });

  // THE BUG THIS VERB SHIPPED WITH, caught by running it: the work root must be org-config's
  // `agent_work_root`, not dispatch's `projectWorkRoot` (= dirname(ctx.home), relative to whichever clone
  // resolved). With the wrong root, `gov work` inside a project resolved the project as "projects" and
  // produced a prompt pointing at `projects/projects/agent.md` — confidently wrong, and it ran fine.
  it("infers the project from the cwd, at any depth, and only under the work root", () => {
    expect(projectFromPath(ROOT, `${ROOT}/PRJ-43-gov`)).to.equal("PRJ-43-gov");
    expect(projectFromPath(ROOT, `${ROOT}/PRJ-43-gov/910-GOV-CICD/src`)).to.equal("PRJ-43-gov");
    expect(projectFromPath(`${ROOT}/`, `${ROOT}/PRJ-43-gov/x`), "a trailing separator changes nothing").to.equal("PRJ-43-gov");
  });

  it("outside the work root there is no project — not a guess", () => {
    expect(projectFromPath(ROOT, "/somewhere/else")).to.equal(undefined);
    expect(projectFromPath(ROOT, ROOT), "the work root itself is not a project").to.equal(undefined);
    expect(projectFromPath(ROOT, `${ROOT}-old/PRJ-1`), "prefix match is not containment").to.equal(undefined);
  });
});

/**
 * `gov work` with flags — the ladder, the consent rule, and refusing to guess without a terminal.
 *
 * The flow already did state resolution (seed if new, join if not cloned, else launch). What is new is that
 * it can be TOLD the project and the agent, so a script reaches the same place a menu user does — and that
 * it asks before doing anything the rest of the org can see.
 */
describe("work — flags, consent, and no-terminal behaviour", () => {
  const seeded = "/work/PRJ-7-alpha";
  // READY means the project dir AND its governance-repo clone exist (workspaceState) — a project dir alone
  // is 'not-cloned', which is a different rung of the ladder.
  const ready = [seeded, `${seeded}/acme-gov/.git`];

  it("--project matches by regex, so a board number finds its project", () => {
    const items = [{ projectId: "PRJ-7-alpha" }, { projectId: "PRJ-43-governance" }, { projectId: "PRJ-107-infra" }];
    expect(matchProjects(items, "43").map((i) => i.projectId)).to.deep.equal(["PRJ-43-governance"]);
    expect(matchProjects(items, "^PRJ-7").map((i) => i.projectId)).to.deep.equal(["PRJ-7-alpha"]);
    expect(matchProjects(items, "PRJ-1").map((i) => i.projectId)).to.deep.equal(["PRJ-107-infra"]);
  });

  // Someone typing `--project=portal(v2` wants a project, not a lecture about escaping.
  it("an invalid regex is matched literally rather than thrown", () => {
    expect(matchProjects([{ projectId: "portal(v2)" }], "portal(v2").map((i) => i.projectId)).to.deep.equal(["portal(v2)"]);
  });

  describe("agent resolution", () => {
    const onPath = (...found: string[]) => (c: string): boolean => found.includes(c);

    it("--agent wins, then $GOV_AGENT, then the one that is installed", () => {
      expect(resolveAgent("cursor", { GOV_AGENT: "claude" }, onPath())).to.deep.equal({ ok: true, agent: "cursor" });
      // The flag names an alias; the value carried is the CATALOG ID, which is what the launch reads (#199).
      expect(resolveAgent(undefined, { GOV_AGENT: "claude" }, onPath())).to.deep.equal({ ok: true, agent: "claude-code" });
      expect(resolveAgent(undefined, {}, onPath("claude"))).to.deep.equal({ ok: true, agent: "claude-code" });
      // the BIN is `cursor-agent`; bare `cursor` is the GUI editor, which is a different choice
      expect(resolveAgent(undefined, {}, onPath("cursor-agent"))).to.deep.equal({ ok: true, agent: "cursor" });
    });

    it("two installed and no preference is a real ambiguity — it asks rather than picking", () => {
      const r = resolveAgent(undefined, {}, onPath("claude", "cursor-agent"));
      expect(r.ok).to.equal(false);
      expect(r.ok === false && r.reason).to.match(/more than one agent/);
      expect(r.ok === false && r.reason, "the fix must be in the message").to.match(/--agent/);
    });

    it("none installed names the flag AND the escape hatch", () => {
      const r = resolveAgent(undefined, {}, onPath());
      expect(r.ok === false && r.reason).to.match(/no agent found/);
      expect(r.ok === false && r.reason, "`--agent shell` needs no agent at all").to.match(/shell/);
    });

    it("an unknown name is refused with the list, not silently ignored", () => {
      expect(resolveAgent("wibble", {}, onPath("claude")).ok).to.equal(false);
    });

    it("the one installed agent is found whatever it is — not only claude or cursor (#199)", () => {
      // It looked for exactly two binaries, so a machine whose only agent was Bob, codex, gemini,
      // copilot or aider reported "no agent found" while the agent sat on PATH.
      expect(resolveAgent(undefined, {}, onPath("bob"))).to.deep.equal({ ok: true, agent: "ibm-bob" });
      expect(resolveAgent(undefined, {}, onPath("aider"))).to.deep.equal({ ok: true, agent: "aider" });
    });
  });

  describe("consent — org-visible acts ask, local ones do not", () => {
    // Picking a `(not started)` entry from the menu IS consent. A regex that happened to match one is not:
    // seeding creates branches in every repo, an anchor issue, and an assignment other people see.
    it("a pattern-matched UNSEEDED project is not seeded without --seed", async () => {
      const { deps: d, ran, out } = unseededDeps({ prompt: async () => "n" });
      const code = await runWorkFlow(d, { projectPattern: "Infra|PRJ-9", interactive: true });
      expect(ran.map((a) => a[0]), "nothing was seeded").to.not.include("seed");
      expect(out.join("\n")).to.match(/has not been started/);
      expect(code).to.equal(0);
    });

    it("--seed authorises it", async () => {
      const { deps: d, ran } = unseededDeps();
      await runWorkFlow(d, { projectPattern: "PRJ-9", agent: "shell", seedOk: true, interactive: false });
      expect(ran.map((a) => a[0])).to.include("seed");
    });

    it("with no terminal it refuses and names the flag — there is nobody to ask", async () => {
      const { deps: d, ran, out } = unseededDeps();
      const code = await runWorkFlow(d, { projectPattern: "PRJ-9", agent: "shell", interactive: false });
      expect(code).to.equal(1);
      expect(ran.map((a) => a[0])).to.not.include("seed");
      expect(out.join("\n")).to.match(/--seed/);
    });

    // Joining only clones. Nobody else sees it, so it needs no permission.
    it("joining a project someone else seeded happens silently", async () => {
      const { deps: d, ran } = deps({ fs: fsWith([]), projects: projects([{ number: 7, title: "Alpha", seeded: true }]) as never });
      await runWorkFlow(d, { projectPattern: "PRJ-7", agent: "shell", seedOk: true, interactive: false });
      expect(ran.some((a) => a[0] === "seed" || a[0] === "join"), "one or the other ran, unprompted").to.equal(true);
    });
  });

  describe("no terminal", () => {
    it("without --project it fails, naming what would have resolved it", async () => {
      const { deps: d, out } = deps();
      const code = await runWorkFlow(d, { interactive: false });
      expect(code).to.equal(2);
      expect(out.join("\n")).to.match(/--project=/);
    });

    it("without --agent it fails AFTER the project is ready, and says where it is", async () => {
      const { deps: d, out, launched } = deps({ fs: fsWith(ready) });
      const code = await runWorkFlow(d, { projectPattern: "PRJ-7", interactive: false });
      expect(code).to.equal(2);
      expect(launched, "nothing was launched").to.deep.equal([]);
      expect(out.join("\n")).to.match(/--agent=/);
      expect(pxAbs(out.join("\n")), "the work was not wasted — say where it landed").to.contain(seeded);
    });

    it("with both flags it runs start to finish, no prompt", async () => {
      const { deps: d, launched } = deps({ fs: fsWith(ready), prompt: async () => { throw new Error("must not prompt"); } });
      const code = await runWorkFlow(d, { projectPattern: "PRJ-7", agent: "claude", interactive: false });
      expect(code).to.equal(0);
      expect(pxDeep(launched)).to.deep.equal([["claude", seeded]]);
    });
  });

  // PRJ-121 intent 05, Item 4, ruling Q5: the live joiner journey drives gov with flags only. `--no-launch` sets the
  // project up exactly as without it — join (or seed, with --seed) — and stops at "ready", starting nothing.
  describe("--no-launch", () => {
    it("joins a project someone else seeded, says where it is, launches nothing and asks nothing", async () => {
      const { deps: d, ran, launched, out } = deps({ fs: fsWith([]), prompt: async () => { throw new Error("must not prompt"); },
        projects: projects([{ number: 7, title: "Alpha", seeded: true }]) as never });
      const code = await runWorkFlow(d, { projectPattern: "PRJ-7", noLaunch: true, interactive: false });
      expect(code, out.join("\n")).to.equal(0);
      expect(ran.map((a) => a[0]), "the project was joined").to.include("join");
      expect(launched, "nothing was started").to.deep.equal([]);
      expect(out.join("\n")).to.match(/is ready at:/).and.to.match(/--no-launch: nothing started/);
    });

    it("needs no --agent: without a terminal it does not fail on the agent question", async () => {
      const { deps: d, launched, out } = deps({ fs: fsWith(ready) });
      const code = await runWorkFlow(d, { projectPattern: "PRJ-7", noLaunch: true, interactive: false });
      expect(code).to.equal(0);
      expect(launched).to.deep.equal([]);
      expect(out.join("\n")).to.not.match(/--agent=/);
    });

    it("still refuses to START an unseeded project without --seed", async () => {
      const { deps: d, ran } = unseededDeps();
      const code = await runWorkFlow(d, { projectPattern: "PRJ-9", noLaunch: true, interactive: false });
      expect(code).to.equal(1);
      expect(ran.map((a) => a[0])).to.not.include("seed");
    });
  });

  describe("--print-prompt", () => {
    it("emits the prompt through the stdout channel and launches nothing", async () => {
      const printed: string[] = [];
      const { deps: d, launched, ran } = deps({ fs: fsWith(ready), printPrompt: (p) => printed.push(p) });
      const code = await runWorkFlow(d, { projectPattern: "PRJ-7", printPromptOnly: true, interactive: false });
      expect(code).to.equal(0);
      expect(printed).to.deep.equal([sessionStartPrompt("PRJ-7-alpha", "acme-gov")]);
      expect(launched, "printing is not starting").to.deep.equal([]);
      expect(ran, "and it changes nothing").to.deep.equal([]);
    });

    // A project that is not on this machine has no directory to run an agent in, so a prompt for it would
    // be a lie — and the caller would paste it into a shell that then fails somewhere less obvious.
    it("refuses for a project that is not ready here, and says how to get it", async () => {
      const printed: string[] = [];
      const { deps: d, out } = deps({ fs: fsWith([]), printPrompt: (p) => printed.push(p) });
      const code = await runWorkFlow(d, { projectPattern: "PRJ-7", printPromptOnly: true, interactive: false });
      expect(code).to.equal(1);
      expect(printed).to.deep.equal([]);
      expect(out.join("\n")).to.match(/gov work --project=/);
    });
  });
});

describe("gov-work — the agent menu offers what exists (#195)", () => {
  // An org's list now goes through the picker (2026-10-08): every approved agent, installed or not. The answers
  // route by question — the picker's `Choose [..]`, the install's `Install … now?` — and anything else is the
  // project picker's "1".
  const route = (choose: string[], install: string[] = []) => {
    const c = [...choose]; const i = [...install];
    return async (q: string): Promise<string> =>
      /Choose \[/.test(q) ? (c.shift() ?? "zz") : /Install .* now\?/.test(q) ? (i.shift() ?? "n") : "1";
  };

  it("nothing installed and an org default → Enter offers to install THAT, then starts it", async () => {
    // The joiner's ordinary case: a new machine, a new person, a container (#196, Q3).
    const installed: string[] = [];
    const { deps: d, out, launched } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "claude-code", default: true }, { id: "cursor" }],
      installAgent: (id: string) => { installed.push(id); return true; },
      prompt: route([""], ["y"]),
    });
    await runWorkFlow(d);
    expect(out.join("\n")).to.match(/1\) Claude Code\s+not installed — choose it to install now · organization default/);
    expect(installed).to.deep.equal(["claude-code"]);
    expect(launched[0]?.[0], "and it starts, rather than telling you to re-run").to.equal("claude-code");
  });

  it("an agent that installs but cannot run is NOT announced as started (#200)", async () => {
    // `installAgent` answers "can it run", not "did the installer succeed". The claim is withdrawn and the person
    // is back at the list; three misses end in a shell, called a shell.
    const { deps: d, out, launched } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "ibm-bob", default: true }],
      installAgent: () => false,                       // installed, no key: not usable
      prompt: route(["", "", ""], ["y", "y", "y"]),
    });
    await runWorkFlow(d);
    expect(out.join("\n"), "no false claim").to.not.match(/IBM Bob is ready/);
    expect(out.join("\n")).to.match(/IBM Bob is not ready yet/);
    expect(launched.map(([a]) => a), "a shell, called a shell").to.deep.equal(["shell"]);
  });

  it("declining every install still gets you a working shell — never a silent install", async () => {
    const { deps: d, launched } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "claude-code", default: true }],
      installAgent: () => { throw new Error("must not be called"); },
      prompt: route(["", "", ""], ["n", "n", "n"]),
    });
    await runWorkFlow(d);
    expect(launched[0]?.[0]).to.equal("shell");
  });

  // PRJ-121, 2026-09-22 — the Policy Owner, on a walk: "I was expecting to see a choice of approved agents rather
  // than forced to use just the default."
  it("every APPROVED agent is offered, in the org's order, the default pre-selected", async () => {
    const asked: string[] = [];
    const { deps: d, out } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "claude-code" }, { id: "ibm-bob", default: true }, { id: "openai-codex" }],
      installAgent: () => true,
      prompt: async (q: string) => { asked.push(q); return route([""], ["y"])(q); },
    });
    await runWorkFlow(d);
    const menu = out.join("\n");
    expect(menu).to.match(/1\) Claude Code/).and.to.match(/2\) IBM Bob\s+not installed.*organization default/).and.to.match(/3\) OpenAI Codex/);
    expect(asked, "Enter means the default").to.include("  Choose [1/2/3] (Enter = 2, IBM Bob) : ");
  });

  it("picking a NON-default approved agent installs and starts THAT one", async () => {
    const installed: string[] = [];
    const { deps: d, launched } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "ibm-bob", default: true }, { id: "claude-code" }],
      installAgent: (id: string) => { installed.push(id); return true; },
      prompt: route(["2"], ["y"]),
    });
    await runWorkFlow(d);
    expect(installed, "not the default — the one chosen").to.deep.equal(["claude-code"]);
    expect(launched[0]?.[0]).to.equal("claude-code");
  });

  it("a bad answer is asked again, and three of them leave you in a shell — never a silent install", async () => {
    let n = 0;
    const { deps: d, launched } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "ibm-bob", default: true }, { id: "claude-code" }],
      installAgent: () => { throw new Error("must not be called"); },
      prompt: async (q: string) => (/Choose \[/.test(q) ? (n++, "zz") : "1"),
    });
    await runWorkFlow(d);
    expect(n, "asked three times").to.equal(3);
    expect(launched[0]?.[0]).to.equal("shell");
  });

  it("with no default, Enter chooses nothing — gov never installs what nobody picked", async () => {
    const asked: string[] = [];
    const { deps: d, launched } = deps({
      hasTool: () => false,
      approvedAgents: () => [{ id: "ibm-bob" }, { id: "claude-code" }],
      installAgent: () => { throw new Error("must not be called"); },
      prompt: async (q: string) => { asked.push(q); return /Choose \[/.test(q) ? "" : "1"; },
    });
    await runWorkFlow(d);
    expect(asked, "and the prompt names no default").to.include("  Choose [1/2] : ");
    expect(launched[0]?.[0]).to.equal("shell");
  });

  it("with nothing installed and no default it explains and opens a shell", async () => {
    // The old menu offered Claude, cursor and Cursor GUI to a machine with none of
    // them, and led with a tool the seeded policy lists as prohibited.
    const { deps: d, out, launched } = deps({ hasTool: () => false });
    await runWorkFlow(d);
    const text = out.join("\n");
    expect(text).to.contain("No AI agent is installed");
    expect(text, "and what could be, with the command").to.contain("npm i -g @anthropic-ai/claude-code");
    expect(text, "and that gov will not sign you up").to.contain("signing in stays yours");
    expect(launched.map(([a]) => a), "shell was always the answer here").to.deep.equal(["shell"]);
  });

  it("one installed approved agent needs no question — it says which and why", async () => {
    // The menu is for the case where neither the org nor the person has an answer
    // (#196, Q9). One installed agent is not that case.
    const { deps: d, out, launched } = deps({ hasTool: (c: string) => c === "claude" });
    await runWorkFlow(d);
    expect(out.join("\n")).to.contain("the only approved agent installed here");
    expect(out.join("\n"), "no menu for a choice of one").to.not.contain("0) later");
    expect(launched[0]?.[0]).to.equal("claude-code");
  });

  it("two installed and no default: the picker asks, and opens the one chosen", async () => {
    const { deps: d, out, launched } = deps({
      hasTool: (c: string) => c === "claude" || c === "cursor-agent",
      approvedAgents: () => [{ id: "claude-code" }, { id: "cursor" }],   // two, no default
      prompt: route(["2"]),
    });
    await runWorkFlow(d);
    expect(out.join("\n")).to.match(/1\) Claude Code\s+installed/).and.to.match(/2\) Cursor\s+installed/);
    expect(launched[0]?.[0]).to.equal("cursor");
  });

  it("honours the org's approved list over what happens to be installed", async () => {
    const { deps: d, out, launched } = deps({
      hasTool: (c: string) => c === "claude" || c === "cursor-agent",
      approvedAgents: () => [{ id: "cursor", default: true }],
    });
    await runWorkFlow(d);
    // Claude is installed and NOT approved here — offering it would put gov's own
    // menu in breach of the policy it seeded.
    expect(out.join("\n")).to.not.contain("Claude Code");
    expect(out.join("\n")).to.contain("the only agent your organization approves");
    expect(launched[0]?.[0]).to.equal("cursor");
  });
});

describe("gov-work — the fork question is asked where the terminal is (#194)", () => {
  /** seed refuses once with a fork suggestion, then succeeds. */
  function forkDeps(answer: string) {
    const proposed = [{ from: "genevaers/Workbench", to: "svm-geneva/Workbench" }];
    let recorded: readonly { from: string; to: string }[] = [];
    let seedCalls = 0;
    let promptCalls = 0;
    const { deps: base, out, ran } = unseededDeps({
      prompt: async (q: string) => {
        promptCalls++;
        if (/Record it and try again/.test(q)) return answer;
        return "1";                                   // project 1, then agent 1
      },
    });
    const d: WorkFlowDeps = {
      ...base,
      run: async (argv: readonly string[]) => {
        ran.push([...argv]);
        // The first seed hits the fork; a seed after the mapping is recorded works.
        if (argv[0] === "seed") return ++seedCalls === 1 && !recorded.length ? 1 : 0;
        return 0;
      },
      pendingRepoOverrides: () => (recorded.length ? [] : proposed),
      applyRepoOverrides: (o) => { recorded = o; return true; },
    };
    return { d, out, ran, recorded: () => recorded, promptCalls: () => promptCalls };
  }

  it("asks with the flow's own prompt, records on yes, and tries again", async () => {
    const w = forkDeps("y");
    await runWorkFlow(w.d);
    expect(w.out.join("\n"), "explains before asking").to.match(/found a fork of that repository/);
    expect(w.recorded()).to.deep.equal([{ from: "genevaers/Workbench", to: "svm-geneva/Workbench" }]);
    expect(w.ran.filter((a) => a[0] === "seed"), "seeded again after recording").to.have.length(2);
  });

  it("records nothing on anything but yes — an unreadable answer is not agreement", async () => {
    // Two earlier attempts asked on a terminal a readline already owned, got an
    // instant empty read, and took it for agreement. Twice.
    for (const answer of ["", "n", "no"]) {
      const w = forkDeps(answer);
      await runWorkFlow(w.d);
      expect(w.recorded(), `answer '${answer}'`).to.have.length(0);
      expect(w.ran.filter((a) => a[0] === "seed"), "and did not retry").to.have.length(1);
      expect(w.out.join("\n")).to.match(/Left alone/);
    }
  });
});

/**
 * GOV-FRM-456 — WHICH BRANCH THE AGENT IS POINTED AT (C01).
 *
 * The prompt used to read everything from `<project>/<workspace-repo>/…`, a worktree on the
 * PROJECT branch. GOV-FRM-456 is explicit that org knowledge, the protocol and policies "must be
 * built, and rebuilt each session, from <DEFAULT_BRANCH>, never from a project branch", while
 * `projects/PRJ-…/` is read from the project branch.
 *
 * That is not a technicality. GOV-FRM-086 lets a project branch edit org knowledge as a PROPOSAL
 * with no governing force — so pointing the agent at the same branch makes an unratified edit
 * the thing it obeys. Self-governing, which GOV-FRM-086 prohibits in as many words, reachable by
 * accident rather than by intent.
 */
describe("gov-work — the session prompt reads governance from the default branch (GOV-FRM-456)", () => {
  const GOV = "/home/t/.gov/acme/gov_repo";

  it("governance comes from the default-branch clone, not the worktree", () => {
    const p = sessionStartPrompt("PRJ-9-infra", "acme-gov", GOV);
    expect(p, "org-config from the default branch").to.contain(`${GOV}/org-config.yaml`);
    expect(p, "and the policy too").to.contain(`${GOV}/framework/framework-specification.md`);
    expect(p, "never the worktree copy of the policy")
      .to.not.contain("acme-gov/framework/framework-specification.md");
  });

  it("project paths still come from the project branch", () => {
    // The other half of GOV-FRM-456: `projects/PRJ-…/` IS the project branch's, and reading it
    // from the default branch would show the state before this project started.
    const p = sessionStartPrompt("PRJ-9-infra", "acme-gov", GOV);
    expect(p).to.contain("acme-gov/projects/PRJ-9-infra/agent.md");
    expect(p).to.contain("acme-gov/projects/PRJ-9-infra/knowledge/todo.md");
  });

  it("says WHICH branch governs, so the agent can apply GOV-FRM-086 itself", () => {
    // The agent is told the rule, not just handed two paths — it has to refuse to treat a
    // project-branch edit as authority, and it cannot do that without knowing which is which.
    expect(sessionStartPrompt("PRJ-9-infra", "acme-gov", GOV)).to.contain("GOV-FRM-086");
  });

  it("falls back to the worktree when no govHome is known, rather than naming a dead path", () => {
    // A wrong-branch read is a governance defect; a path that does not exist is a dead end that
    // stops the session. Neither is good, and the first at least proceeds.
    const p = sessionStartPrompt("PRJ-9-infra", "acme-gov");
    expect(p).to.contain("acme-gov/org-config.yaml");
  });
});


// PRJ-121, 2026-09-22 — a local walk: pages of 11, then 1, then 7; every `m` re-ran a 10-second gh call; a
// dropped connection was reported as "no projects"; and Work, promised as "continue the current project",
// listed every project instead.
describe("Work — paging, the board cache, an honest failure, the current project", () => {
  // 40 boards; only every 4th is mine (anchored to rk), the rest belong to others — so a board-sized page
  // would show a quarter of its size, varying.
  const many = Array.from({ length: 40 }, (_, i) => ({ number: 100 - i, title: `P${100 - i}` }));
  const mine = Object.fromEntries(many.filter((_, i) => i % 4 === 0).map((b) => [b.number, ["rk"]]));
  const others = Object.fromEntries(many.filter((_, i) => i % 4 !== 0).map((b) => [b.number, ["someone-else"]]));

  // The same arithmetic, now on the ONE list whose eligibility costs a call per board: "you could start".
  // 40 un-anchored boards, of which every 4th is writable — a board-sized page would show a quarter of its
  // size, varying, which is precisely the 11-then-1-then-7 defect.
  const writableEvery4th = (n: number): boolean => (100 - n) % 4 === 0;

  it("a page is FULL — `limit` of the boards I can start, scanning as many as that takes", () => {
    const { deps: d } = deps({ projects: projects(many), anchor: anchorFor({}), canWriteBoard: writableEvery4th });
    const first = unstartedPage(d, 5, 0);
    expect(first.items).to.have.length(5);
    expect(first.more).to.equal(true);
    const second = unstartedPage(d, 5, first.nextOffset);
    expect(second.items).to.have.length(5);
    expect(second.items[0]!.boardNumber, "no project skipped or repeated").to.be.lessThan(first.items[4]!.boardNumber);
  });

  it("the last page says there is no more", () => {
    const { deps: d } = deps({ projects: projects(many), anchor: anchorFor({}), canWriteBoard: writableEvery4th });
    const all = unstartedPage(d, 100, 0);
    expect(all.items).to.have.length(10);
    expect(all.more).to.equal(false);
  });

  it("the board list is fetched ONCE per flow, however many pages are shown", async () => {
    let calls = 0;
    const counted: Projects = { listBoards: (o) => { calls++; return projects(many).listBoards(o); } };
    const answers = ["m", "m", "0"];
    const { deps: d } = deps({ projects: counted, anchor: anchorFor({ ...mine, ...others }), prompt: async () => answers.shift() ?? "0" });
    await runWorkFlow(d);
    expect(calls).to.equal(1);
  });

  it("GitHub not answering is said as that — never 'no projects'", async () => {
    const failing: Projects = { listBoards: () => [], lastFailure: () => "Command failed: gh project list … EOF" };
    const { deps: d, out } = deps({ projects: failing });
    const code = await runWorkFlow(d);
    expect(code).to.equal(1);
    expect(out.join("\n")).to.contain("Could not reach GitHub").and.not.contain("No active or startable projects");
  });

  it("an empty answer that DID come back is still 'no projects', without the retired Admin ▸ manage hint", async () => {
    const { deps: d, out } = deps({ projects: projects([]) });
    await runWorkFlow(d);
    expect(out.join("\n")).to.contain("No active or startable projects").and.not.contain("Admin ▸ manage");
  });

  it("standing in a project, Work continues IT — no list", async () => {
    const { deps: d, out } = deps({ prompt: async () => { throw new Error("should not ask for a project"); } });
    await runWorkFlow(d, { currentProject: "PRJ-7-alpha", printPromptOnly: true });
    const text = out.join("\n");
    expect(text).to.contain("Continuing PRJ-7-alpha — the project you are in");
    expect(text).to.not.contain("Select a project");
  });

  it("a named --project wins over the one you stand in", async () => {
    const { deps: d, out } = deps({ projects: projects([{ number: 7, title: "Alpha" }, { number: 8, title: "Beta" }]), anchor: anchorFor({ 7: ["rk"], 8: ["rk"] }) });
    await runWorkFlow(d, { currentProject: "PRJ-7-alpha", projectPattern: "beta", printPromptOnly: true });
    expect(out.join("\n")).to.not.contain("Continuing PRJ-7-alpha");
  });
});

/**
 * AN ORGANIZATION THAT RUNS NO AI AGENTS — gov's fixed process, complete on its own.
 *
 * Fixed behaviour must be complete on its own; agentic behaviour is additive. An org that recorded
 * `authorized_agents: none` used to meet the agent machinery anyway: `approvedAgents()` returned an
 * empty list, that was read as "has not decided", and the whole framework catalogue was offered for
 * install. The decision had been made; gov argued with it.
 */
/**
 * GOV-FRM-461 — `--agent=<id>` IS CHECKED AGAINST authorized_agents, like the menu.
 *
 * The menu offered approved agents only, but the flag (and `$GOV_AGENT`, which resolves into it) went straight to
 * the launch: the one path a script takes skipped the organization's decision.
 */
describe("gov-work — --agent must be an authorized agent (GOV-FRM-461)", () => {
  const seeded = "/work/PRJ-7-alpha";
  const ready = [seeded, `${seeded}/acme-gov/.git`];
  const onlyBob = () => [{ id: "ibm-bob", default: true }];

  it("GOV-FRM-461: refuses to launch an agent the organization did not authorize, and says what to do", async () => {
    const { deps: d, out, launched } = deps({ fs: fsWith(ready), approvedAgents: onlyBob, prompt: async () => { throw new Error("must not ask"); } });
    const code = await runWorkFlow(d, { projectPattern: "PRJ-7", agent: "claude", interactive: false });
    const text = out.join("\n");
    expect(code).to.equal(2);
    expect(launched, "nothing started").to.deep.equal([]);
    expect(text).to.contain("`--agent=claude` names an agent your organization has not authorized");
    expect(text, "what IS authorized").to.contain("lists: ibm-bob");
    expect(text, "and both ways forward").to.contain("--agent=<id>").and.contain("gov agent approve claude-code");
  });

  it("GOV-FRM-461: launches an authorized agent named by flag, alias or catalog id", async () => {
    for (const agent of ["ibm-bob"]) {
      const { deps: d, launched } = deps({ fs: fsWith(ready), approvedAgents: onlyBob });
      expect(await runWorkFlow(d, { projectPattern: "PRJ-7", agent, interactive: false })).to.equal(0);
      expect(pxDeep(launched)).to.deep.equal([[agent, seeded]]);
    }
    const { deps: d, launched } = deps({ fs: fsWith(ready), approvedAgents: () => [{ id: "claude-code" }] });
    expect(await runWorkFlow(d, { projectPattern: "PRJ-7", agent: "claude", interactive: false })).to.equal(0);
    expect(launched.length).to.equal(1);
  });

  it("GOV-FRM-461: cursor-gui is Cursor — authorized exactly when cursor is", () => {
    expect(unauthorizedAgentLines("cursor-gui", [{ id: "cursor" }])).to.equal(null);
    expect(unauthorizedAgentLines("cursor-gui", [{ id: "claude-code" }])).to.not.equal(null);
  });

  it("GOV-FRM-461: an org that has not decided falls back to the framework's list, and the refusal says so", () => {
    expect(unauthorizedAgentLines("claude-code", null), "on the framework's list").to.equal(null);
    expect(unauthorizedAgentLines("windsurf", null)!.join("\n"), "deferred, so not on it").to.contain("has not chosen its agents yet");
  });

  it("a shell is never an agent, so it is never refused", () => {
    expect(unauthorizedAgentLines("shell", [{ id: "ibm-bob" }])).to.equal(null);
  });
});

describe("gov-work — structure-only: agents off, process intact", () => {
  const seeded = "/work/PRJ-7-alpha";
  const ready = [seeded, `${seeded}/acme-gov/.git`];
  /** The `[]` the reader produces from `authorized_agents: none` — an answer, not a gap. */
  const none = () => [] as readonly { readonly id: string }[];

  it("explains that agents are off, names the file and the way to turn them on", async () => {
    const { deps: d, out } = deps({ fs: fsWith(ready), approvedAgents: none, prompt: async () => { throw new Error("must not ask"); } });
    const code = await runWorkFlow(d, { projectPattern: "PRJ-7", interactive: true });
    const text = out.join("\n");
    expect(code).to.equal(0);
    expect(text).to.contain("AI agents are OFF for this organization");
    expect(text).to.contain("authorized_agents: none");
    expect(text, "and the one command that changes it").to.contain("gov agent approve <id>");
  });

  it("does not offer, install or launch an agent — and never asks which", async () => {
    const installed: string[] = [];
    const { deps: d, out, launched } = deps({
      fs: fsWith(ready), approvedAgents: none, hasTool: () => false,
      installAgent: (id: string) => { installed.push(id); return true; },
      prompt: async () => { throw new Error("must not ask"); },
    });
    await runWorkFlow(d, { projectPattern: "PRJ-7", interactive: true });
    const text = out.join("\n");
    expect(installed, "nothing installed on an org that authorized nothing").to.deep.equal([]);
    expect(launched.map((l) => l[0]), "a shell, which is the whole point of the fixed process").to.deep.equal(["shell"]);
    expect(text, "the framework's list is NOT proposed as theirs").to.not.contain("Which would you like to install");
    expect(text).to.not.contain("No AI agent is installed");
    expect(text).to.not.contain("Claude Code");
  });

  it("GOV-FRM-446 the project itself is still made ready — the process is what they came for", async () => {
    const { deps: d, out, ran } = deps({ fs: fsWith([]), approvedAgents: none, prompt: async () => "y" });
    await runWorkFlow(d, { projectPattern: "PRJ-7", interactive: true });
    expect(ran.map((a) => a[0]), "it still clones/seeds").to.include("join");
    expect(pxAbs(out.join("\n"))).to.contain(seeded);
  });

  it("refuses an explicit --agent rather than quietly opening a shell and reporting success", async () => {
    // Substituting a shell and calling it done is the fallback-indistinguishable-from-success
    // shape this flow keeps removing (#199). A script that asked for an agent must hear no.
    const { deps: d, out, launched } = deps({ fs: fsWith(ready), approvedAgents: none });
    const code = await runWorkFlow(d, { projectPattern: "PRJ-7", agent: "claude-code", interactive: false });
    expect(code).to.equal(2);
    expect(launched, "nothing started").to.deep.equal([]);
    expect(out.join("\n")).to.contain("--agent=claude-code` cannot be honoured");
    expect(out.join("\n"), "and both ways forward are named").to.contain("--agent=shell");
  });

  it("--agent=shell is still honoured — a shell was never an agent", async () => {
    const { deps: d, launched } = deps({ fs: fsWith(ready), approvedAgents: none });
    const code = await runWorkFlow(d, { projectPattern: "PRJ-7", agent: "shell", interactive: false });
    expect(code).to.equal(0);
    expect(pxDeep(launched)).to.deep.equal([["shell", seeded]]);
  });

  it("an org that has NOT decided is untouched — it still gets the framework's list", async () => {
    // The distinction this whole change rests on: null is a gap, [] is a decision.
    const { deps: d, out } = deps({
      fs: fsWith(ready), approvedAgents: () => null, hasTool: () => false,
      prompt: async () => "",
    });
    await runWorkFlow(d, { projectPattern: "PRJ-7", interactive: true });
    expect(out.join("\n")).to.not.contain("AI agents are OFF");
  });

  it("ensureRootProtocol mirrors NOTHING — nine vendor files for nine tools they do not use", () => {
    // The worst of it: CLAUDE.md, GEMINI.md, AGENTS.md, .cursor/, .clinerules/ and the rest
    // appeared in every project directory of an org that had told gov it runs no agents.
    const writes: string[] = [];
    const fs = {
      ...fsWith([]),
      readFile: (f: string) => (px(f).endsWith("/acme-gov/policies/governance.yaml")
        ? "authorized_agents: none\n"
        : "# rendered protocol"),                            // everything IS rendered — and still not mirrored
      writeFile: (p: string) => writes.push(px(p)),
      mkdirp: () => {},
    };
    const r = ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs));
    expect(r.structureOnly).to.equal(true);
    expect(r.placed).to.deep.equal([]);
    expect(writes, "not one vendor file").to.deep.equal([]);
  });

  it("…and mirrors everything as before for an org that DID authorize an agent", () => {
    const writes: string[] = [];
    const fs = {
      ...fsWith([]),
      readFile: (f: string) => (px(f).endsWith("/acme-gov/policies/governance.yaml")
        ? 'authorized_agents:\n  default: "claude-code"\n'
        : px(f).includes("/agent/harness/") ? "# rendered protocol" : null),
      writeFile: (p: string) => writes.push(px(p)),
      mkdirp: () => {},
    };
    const r = ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs));
    expect(r.structureOnly).to.equal(false);
    expect(writes).to.include("/work/PRJ-9/CLAUDE.md");
    expect(r.placed.length, "every rendered file").to.be.greaterThan(1);
  });

  it("an UNANSWERED org-config mirrors as before — only a decision turns the mirror off", () => {
    const writes: string[] = [];
    const fs = {
      ...fsWith([]),
      readFile: (f: string) => (px(f).endsWith("/acme-gov/policies/governance.yaml")
        ? 'org_name: "Acme"\nauthorized_agents:\n  default: ""\n'                // the shipped template
        : px(f).includes("/agent/harness/") ? "# rendered protocol" : null),
      writeFile: (p: string) => writes.push(px(p)),
      mkdirp: () => {},
    };
    expect(ensureRootProtocol(fs, "/work/PRJ-9", "acme-gov", harnessAtDefault(fs)).structureOnly).to.equal(false);
    expect(writes).to.include("/work/PRJ-9/CLAUDE.md");
  });
});

/**
 * EVERY APPROVED AGENT IS A CHOICE (Policy Owner, 2026-10-08) — and an agent whose ACCOUNT stops it is said to be
 * stopped, not sent round the first-run loop (F24).
 *
 * svm-geneva approved IBM Bob (default), OpenAI Codex and Claude Code; only Bob was installed. gov said "Using IBM
 * Bob — the only approved agent installed here" and launched it. Then Bob's free trial had expired, and gov called
 * that a first-run step and offered to open Bob again.
 */
describe("gov-work — the agent picker lists every approved agent (2026-10-08)", () => {
  const GENEVA = [{ id: "ibm-bob", default: true }, { id: "openai-codex" }, { id: "claude-code" }];

  /** A Geneva machine: Bob only. `answers` are the agent picker's, in order; installs answer from `install`. */
  function geneva(over: Partial<WorkFlowDeps> & { answers?: string[]; install?: string[]; ways?: string[] } = {}) {
    const asked: string[] = [];
    const installed: string[] = [];
    const answers = [...(over.answers ?? [""])];
    const install = [...(over.install ?? [])];
    const ways = [...(over.ways ?? [])];   // F237: the way question, answered apart from the agent question
    const { answers: _a, install: _i, ways: _w, ...rest } = over;
    const made = deps({
      hasTool: (c: string) => c === "bob",
      approvedAgents: () => GENEVA,
      config: { githubOrg: "svm-geneva", workspaceRepo: "acme-gov", agentWorkRoot: "/work", orgName: "Geneva ERS" },
      installAgent: (id: string) => { installed.push(id); return true; },
      prompt: async (q: string) => {
        asked.push(q);
        if (/Choose \[/.test(q)) return answers.shift() ?? "zz";
        if (/Choose how \[/.test(q)) return ways.shift() ?? "";
        if (/Install .* now\?/.test(q)) return install.shift() ?? "n";
        return "1";
      },
      ...rest,
    });
    return { ...made, asked, installed };
  }

  it("shows all three, says what each costs, and Enter opens the default", async () => {
    const { deps: d, out, asked, launched } = geneva();
    expect(await runWorkFlow(d)).to.equal(0);
    const text = out.join("\n");
    expect(text).to.contain([
      "  Agent for PRJ-7 (approved by Geneva ERS):",
      "    1) IBM Bob        installed · organization default",
      "    2) OpenAI Codex   not installed — choose it to install now",
      "    3) Claude Code    not installed — choose it to install now",
    ].join("\n"));
    expect(asked).to.include("  Choose [1/2/3] (Enter = 1, IBM Bob) : ");
    expect(text, "no silent pick any more").to.not.contain("the only approved agent installed here");
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  it("choosing an agent that is not installed offers the install, then opens it", async () => {
    const { deps: d, installed, launched } = geneva({ answers: ["2"], install: ["y"] });
    await runWorkFlow(d);
    expect(installed).to.deep.equal(["openai-codex"]);
    expect(launched.map(([a]) => a)).to.deep.equal(["openai-codex"]);
  });

  it("declining the install goes back to the list — nothing installed, nothing opened behind your back", async () => {
    const { deps: d, installed, launched, asked } = geneva({ answers: ["3", "1"], install: ["n"] });
    await runWorkFlow(d);
    expect(installed).to.deep.equal([]);
    expect(asked.filter((q) => /Choose \[/.test(q)), "asked twice").to.have.length(2);
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  it("an install that does not leave the agent ready goes back to the list too", async () => {
    const { deps: d, out, launched } = geneva({ answers: ["2", "1"], install: ["y"], installAgent: () => false });
    await runWorkFlow(d);
    expect(out.join("\n")).to.contain("OpenAI Codex is not ready yet");
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  // ── Policy Owner, 2026-10-12: a list only when there is a choice; Enter is what you used LAST TIME ───────────
  /** An in-memory disk holding gov's per-person state; nothing else exists on it. */
  const memFs = (seed: Record<string, string> = {}) => {
    const files = new Map<string, string>(Object.entries(seed).map(([k, v]) => [px(k), v]));
    const fs: Fs = { ...fsWith([]), readFile: (f) => files.get(px(f)) ?? null, writeFile: (f, c) => { files.set(px(f), c); }, mkdirp() {} };
    return { fs, files };
  };
  const RECORD_7 = "/work/preferences/rk/state/agent/PRJ-7-alpha.json";
  const last = (agent: string) => JSON.stringify({ agent, at: "2026-10-11T00:00:00.000Z" });

  it("resuming a project: Enter is the agent you used LAST TIME on it", async () => {
    const { fs } = memFs({ [RECORD_7]: last("claude-code") });
    const { deps: d, asked, out, launched } = geneva({ fs, hasTool: (c: string) => c === "bob" || c === "claude", answers: [""] });
    await runWorkFlow(d);
    expect(asked).to.include("  Choose [1/2/3] (Enter = 3, Claude Code) : ");
    expect(out.join("\n")).to.match(/3\) Claude Code\s+installed · used last time/);
    expect(launched.map(([a]) => a)).to.deep.equal(["claude-code"]);
  });

  it("last time's agent no longer installed: Enter falls back to the org default", async () => {
    const { fs } = memFs({ [RECORD_7]: last("claude-code") });
    const { deps: d, asked } = geneva({ fs, answers: ["1"] });   // Bob only on this machine
    await runWorkFlow(d);
    expect(asked).to.include("  Choose [1/2/3] (Enter = 1, IBM Bob) : ");
  });

  it("last time's agent the org no longer approves: Enter falls back to the org default", async () => {
    const { fs } = memFs({ [RECORD_7]: last("cursor") });
    const { deps: d, asked } = geneva({ fs, hasTool: (c: string) => c === "bob" || c === "cursor-agent", answers: ["1"] });
    await runWorkFlow(d);
    expect(asked).to.include("  Choose [1/2/3] (Enter = 1, IBM Bob) : ");
  });

  it("seeding a project from scratch: Enter is the org default, whatever an old record says", async () => {
    const { fs } = memFs({ "/work/preferences/rk/state/agent/PRJ-9-infra.json": last("claude-code") });
    const { deps: d, asked, launched } = geneva({
      fs, hasTool: (c: string) => c === "bob" || c === "claude", answers: [""],
      projects: projects([{ number: 9, title: "Infra" }]), anchor: anchorFor({}),
    });
    await runWorkFlow(d);
    expect(asked).to.include("  Choose [1/2/3] (Enter = 1, IBM Bob) : ");
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  // ── PRJ-121 F232 (ruled 2026-12-10): which agent, then how it runs ─────────────────────────────────────────
  it("F232: choosing Claude Code with VS Code here asks how it runs, launches it in VS Code, and remembers the way", async () => {
    const { fs, files } = memFs();
    const { deps: d, asked, out, launched } = geneva({
      fs, hasTool: (c: string) => c === "bob" || c === "claude", vscodeCli: () => "/Applications/VSC/code", answers: ["3"], ways: ["2"],
    });
    await runWorkFlow(d);
    expect(out.join("\n")).to.contain("How should Claude Code run?");
    expect(asked).to.include("  Choose how [1/2] (Enter = 1, in the terminal) : ");
    expect(launched.map(([a]) => a)).to.deep.equal(["claude-code@vscode"]);
    expect(JSON.parse(files.get(px(RECORD_7))!).agent).to.equal("claude-code@vscode");
    // Next time, Enter is that agent AND that way, with no second question.
    const again = geneva({ fs, hasTool: (c: string) => c === "bob" || c === "claude", vscodeCli: () => "/Applications/VSC/code", answers: [""] });
    await runWorkFlow(again.deps);
    expect(again.asked).to.include("  Choose [1/2/3] (Enter = 3, Claude Code in VS Code — as last time) : ");
    expect(again.out.join("\n")).to.not.contain("How should Claude Code run?");
    expect(again.launched.map(([a]) => a)).to.deep.equal(["claude-code@vscode"]);
  });

  // Policy Owner, 2026-12-10: gov must get the person's permission before adding an agent's extension to VS Code.
  it("F232: the agent's VS Code extension is added only after the person says yes", async () => {
    const added: string[] = [];
    const prompts: string[] = [];
    const { deps: d, launched } = geneva({
      hasTool: (c: string) => c === "bob" || c === "claude", vscodeCli: () => "/Applications/VSC/code",
      vscodeHasExtension: () => false, addVscodeExtension: (id: string) => { added.push(id); return true; },
      answers: ["3"], ways: ["2"],
    });
    const ask = d.prompt;
    const withYes = { ...d, prompt: async (q: string) => { prompts.push(q); return /Add it to VS Code now\?/.test(q) ? "y" : ask(q); } };
    await runWorkFlow(withYes);
    expect(prompts).to.include("  Claude Code needs its VS Code extension (anthropic.claude-code). Add it to VS Code now? [Y/n] : ");
    expect(added).to.deep.equal(["anthropic.claude-code"]);
    expect(launched.map(([a]) => a)).to.deep.equal(["claude-code@vscode"]);
  });

  it("F232/F237: a no leaves VS Code untouched and does not open it — the installed way is offered instead", async () => {
    const added: string[] = [];
    const asked: string[] = [];
    const { deps: d, out, launched } = geneva({
      hasTool: (c: string) => c === "bob" || c === "claude", vscodeCli: () => "/Applications/VSC/code",
      vscodeHasExtension: () => false, addVscodeExtension: (id: string) => { added.push(id); return true; },
      answers: ["3"], ways: ["2"],
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => { asked.push(q); return /Add it to VS Code now\?/.test(q) ? "n" : ask(q); } });
    expect(added, "nothing added without a yes").to.deep.equal([]);
    expect(out.join("\n")).to.contain("Not added. Add anthropic.claude-code from VS Code's Extensions view");
    expect(asked).to.include("  Use Claude Code in the terminal instead? [Y/n] : ");
    expect(launched.map(([a]) => a), "VS Code was not opened; the terminal way was").to.deep.equal(["claude-code"]);
  });

  it("F237: a no to the other way too goes back to the list", async () => {
    const { deps: d, launched } = geneva({
      hasTool: (c: string) => c === "bob" || c === "claude", vscodeCli: () => "/Applications/VSC/code",
      vscodeHasExtension: () => false, addVscodeExtension: () => true, answers: ["3", "1"], ways: ["2"],
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => (/Add it to VS Code now\?|instead\?/.test(q) ? "n" : ask(q)) });
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  it("F232: the extension already in VS Code: no question", async () => {
    const asked: string[] = [];
    const { deps: d, launched } = geneva({
      hasTool: (c: string) => c === "bob" || c === "claude", vscodeCli: () => "/Applications/VSC/code",
      vscodeHasExtension: () => true, addVscodeExtension: () => { throw new Error("must not add"); }, answers: ["3"], ways: ["2"],
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => { asked.push(q); return ask(q); } });
    expect(asked.some((q) => /Add it to VS Code/.test(q))).to.equal(false);
    expect(launched.map(([a]) => a)).to.deep.equal(["claude-code@vscode"]);
  });

  it("F237: VS Code not here — the way question still shows it, with where to get it; Enter is the terminal", async () => {
    const { deps: d, out, launched } = geneva({ hasTool: (c: string) => c === "bob" || c === "claude", answers: ["3"], ways: [""] });
    await runWorkFlow(d);
    const text = out.join("\n");
    expect(text).to.contain("How should Claude Code run?");
    expect(text).to.match(/2\) in VS Code\s+not installed — choose it to open its download page/);
    expect(launched.map(([a]) => a)).to.deep.equal(["claude-code"]);
  });

  it("F237: a way gov cannot install — with a yes its page opens; installed meanwhile, it launches", async () => {
    let here = false;
    const opened: string[] = [];
    const { deps: d, out, launched } = geneva({
      approvedAgents: () => [{ id: "ibm-bob", default: true }],
      hasTool: (c: string) => c === "bob" || (c === "bob-ide" && here), ways: ["2"],
      openPage: (u: string) => { opened.push(u); here = true; return true; },
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => (/Open its download page\?/.test(q) ? "y" : ask(q)) });
    expect(opened).to.deep.equal(["https://bob.ibm.com/download"]);
    expect(out.join("\n")).to.contain("✓ IBM Bob, the Bob IDE is here.");
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob@editor"]);
  });

  it("F237: a no to the download page → the installed terminal way is offered instead; nothing opened", async () => {
    const opened: string[] = [];
    const { deps: d, launched } = geneva({
      approvedAgents: () => [{ id: "ibm-bob", default: true }], ways: ["2"],
      openPage: (u: string) => { opened.push(u); return true; },
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => (/Open its download page\?/.test(q) ? "n" : ask(q)) });
    expect(opened).to.deep.equal([]);
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  it("F238: the page cannot open here (SSH) — the address is printed with which download is this machine's", async () => {
    const { deps: d, out } = geneva({
      approvedAgents: () => [{ id: "ibm-bob", default: true }], ways: ["2"],
      openPage: () => false, machine: "Linux arm64",
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => (/Open its download page\?/.test(q) ? "y" : ask(q)) });
    const text = out.join("\n");
    expect(text).to.contain("Open this page in your browser: https://bob.ibm.com/download");
    expect(text).to.contain("Choose the Linux arm64 download — that is this machine.");
  });

  it("F238: a page that opened here needs no hint — the browser is on this machine", async () => {
    const { deps: d, out } = geneva({
      approvedAgents: () => [{ id: "ibm-bob", default: true }], ways: ["2"],
      openPage: () => true, machine: "Linux arm64",
    });
    const ask = d.prompt;
    await runWorkFlow({ ...d, prompt: async (q: string) => (/Open its download page\?/.test(q) ? "y" : ask(q)) });
    expect(out.join("\n")).to.not.contain("that is this machine");
  });

  it("F238: machineLabel names the system the way download pages do", () => {
    expect(machineLabel("darwin", "arm64")).to.equal("macOS arm64");
    expect(machineLabel("linux", "x64")).to.equal("Linux x64");
    expect(machineLabel("win32", "arm64")).to.equal("Windows arm64");
    expect(machineLabel("freebsd", "x64")).to.equal("freebsd x64");
  });

  it("F234: the VS Code link carries the whole protocol, URL-encoded, and an extension without a link still pastes", () => {
    const prompt = "Run the session-start protocol: read CLAUDE.md & post the manifest?\nThen stop.";
    const spec = agentLaunchSpec("claude-code@vscode", "/p", prompt, { HOME: "/Users/x" }, undefined, () => false, "linux");
    const url = new URL(spec!.openUrl!.url);
    expect(url.protocol + "//" + url.host + url.pathname).to.equal("vscode://anthropic.claude-code/open");
    expect(url.searchParams.get("prompt")).to.equal(prompt);
    expect([...url.searchParams.keys()]).to.deep.equal(["prompt"]);
    const noLink = AGENT_CATALOG.map((a) => a.id !== "claude-code" ? a : { ...a, variants: a.variants?.map((v) => v.kind === "extension" ? { ...v, openPromptUrl: undefined } : v) });
    const pasted = agentLaunchSpec("claude-code@vscode", "/p", prompt, { HOME: "/Users/x" }, noLink, () => false, "linux");
    expect(pasted?.openUrl).to.equal(undefined);
    expect(pasted?.promptToPaste).to.equal(prompt);
  });

  it("F232: a VS Code way launches VS Code on the project, makes sure of the extension, and is governed like the CLI", () => {
    const app = "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";
    const spec = agentLaunchSpec("claude-code@vscode", "/p", "GO", { HOME: "/Users/x" }, undefined, (q) => q === app, "darwin");
    expect(spec).to.deep.include({ cmd: app, args: ["/p"], detached: true, ensureExtension: { cli: app, id: "anthropic.claude-code" } });
    // F234: then the agent's own panel opens with the protocol filled in — so there is nothing to paste.
    expect(spec?.openUrl).to.deep.equal({ cli: app, url: "vscode://anthropic.claude-code/open?prompt=GO" });
    expect(spec?.promptToPaste).to.equal(undefined);
    expect(agentLaunchSpec("ibm-bob@editor", "/p", "GO")).to.deep.include({ cmd: "bob-ide", args: ["/p"], detached: true });
    expect(harnessFileFor("claude-code@vscode")).to.equal("CLAUDE.md");
    expect(unauthorizedAgentLines("claude-code@vscode", [{ id: "claude-code" }])).to.equal(null);
    expect(unauthorizedAgentLines("claude-code@vscode", [{ id: "cursor" }])).to.not.equal(null);
    expect(agentKindFromFlag("claude-code@vscode")).to.equal("claude-code@vscode");
    expect(agentKindFromFlag("aider@vscode"), "a way the catalog does not have").to.equal(null);
  });

  it("the choice is recorded per project and per developer, locally, once it is made", async () => {
    const { fs, files } = memFs();
    const { deps: d } = geneva({ fs, answers: ["2"], install: ["y"] });
    await runWorkFlow(d);
    const rec = files.get(px(RECORD_7));
    expect(rec, "written under the person's own state folder").to.be.a("string");
    expect(JSON.parse(rec!).agent).to.equal("openai-codex");
    // …and the next session on the project offers it as Enter.
    const again = geneva({ fs, hasTool: (c: string) => c === "bob" || c === "codex", answers: [""] });
    await runWorkFlow(again.deps);
    expect(again.asked).to.include("  Choose [1/2/3] (Enter = 2, OpenAI Codex) : ");
  });

  it("ONE approved agent, installed: no agent list — only how it runs (F237), then one line says which and why", async () => {
    const { fs, files } = memFs();
    const { deps: d, out, asked, launched } = geneva({ fs, approvedAgents: () => [{ id: "ibm-bob", default: true }] });
    await runWorkFlow(d);
    expect(asked.some((q) => /Choose \[/.test(q)), "no agent question").to.equal(false);
    expect(asked).to.include("  Choose how [1/2] (Enter = 1, in the terminal) : ");
    expect(out.join("\n")).to.not.contain("Agent for");
    expect(out.filter((l) => /IBM Bob/.test(l))).to.deep.equal(["  How should IBM Bob run?", "  Opening IBM Bob — the only agent your organization approves."]);
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
    expect(JSON.parse(files.get(px(RECORD_7))!).agent, "and recorded like any choice").to.equal("ibm-bob");
  });

  it("work.agent.ask=never on a resumed project opens last time's agent, and says that is why", async () => {
    const { fs } = memFs({ [RECORD_7]: last("claude-code") });
    const { deps: d, out, launched } = geneva({ fs, hasTool: (c: string) => c === "bob" || c === "claude" });
    await runWorkFlow(d, { agentAsk: "never" });
    expect(out.join("\n")).to.contain("Using Claude Code — the agent you used last time on this project.");
    expect(launched.map(([a]) => a)).to.deep.equal(["claude-code"]);
  });

  it("work.agent.ask=never: no question — but gov names the agent and says how to change that", async () => {
    const { deps: d, out, asked, launched } = geneva();
    await runWorkFlow(d, { agentAsk: "never" });
    expect(asked.some((q) => /Choose \[/.test(q))).to.equal(false);
    expect(out.join("\n")).to.contain("Using IBM Bob");
    expect(out.join("\n")).to.contain("gov preferences set work.agent.ask always");
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  it("no terminal: no question, the default is used, and gov says so — it never hangs", async () => {
    const { deps: d, out, launched } = geneva({
      fs: fsWith(["/work/PRJ-7-alpha", "/work/PRJ-7-alpha/acme-gov/.git"]),
      prompt: async () => { throw new Error("must not prompt"); },
    });
    expect(await runWorkFlow(d, { projectPattern: "PRJ-7", interactive: false })).to.equal(0);
    expect(out.join("\n")).to.match(/No terminal to ask in/);
    expect(out.join("\n")).to.contain("IBM Bob");
    expect(launched.map(([a]) => a)).to.deep.equal(["ibm-bob"]);
  });

  it("F24: an expired trial is said plainly, and the list comes back WITHOUT that agent", async () => {
    const launches: string[] = [];
    const { deps: d, out, asked, installed } = geneva({
      answers: ["", "1"], install: ["y"],
      launch: async (agent) => {
        launches.push(agent);
        return agent === "ibm-bob" ? { blocked: "account" as const, reason: "its account's free trial has expired" } : 0;
      },
    });
    expect(await runWorkFlow(d)).to.equal(0);
    const text = out.join("\n");
    expect(text).to.contain("IBM Bob cannot run: its account's free trial has expired — that is between you and IBM, gov cannot fix it.");
    expect(text, "not the first-run story").to.not.match(/licence|signing in/);
    const second = text.slice(text.lastIndexOf("Agent for"));
    expect(second, "Bob is gone from the second list").to.not.contain("IBM Bob");
    expect(asked.filter((q) => /Choose \[/.test(q))[1]).to.equal("  Choose [1/2] : ");
    expect(installed).to.deep.equal(["openai-codex"]);
    expect(launches).to.deep.equal(["ibm-bob", "openai-codex"]);
  });

  it("F24: with no other approved agent left, gov stops and says where the project is", async () => {
    const { deps: d, out } = geneva({
      approvedAgents: () => [{ id: "ibm-bob", default: true }],
      launch: async () => ({ blocked: "account" as const, reason: "its account's free trial has expired" }),
    });
    expect(await runWorkFlow(d)).to.equal(1);
    expect(out.join("\n")).to.contain("gov cannot fix it");
    expect(out.join("\n")).to.match(/No other approved agent/);
  });
});
