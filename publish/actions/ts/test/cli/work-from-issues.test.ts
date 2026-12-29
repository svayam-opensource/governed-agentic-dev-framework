// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov work <issue-ref>[,…]` — the executor (gadf#479 slice 2), against the memory ports. The work flow and
 * `gov task` are recorded calls: what is asserted is the ORDER (set up → task → launch) and what reached the
 * tracker (board, anchor, issues on it, moves).
 */
import { expect } from "chai";
import { startFromIssues, workPositional, type StartFromIssuesDeps } from "../../src/cli/work-from-issues.js";
import { MAX_GROUP, STARTED_FROM_ISSUES_LABEL } from "../../src/project/start-from-issues.js";
import { createGovProject, type ProjectEnv } from "../../src/project/create.js";
import { createMemoryWorkTracker, type MemoryWorkTracker } from "../../src/adapters/memory/work-tracker.js";
import { createMemoryVcs } from "../../src/adapters/memory/vcs.js";
import type { ProjectRef } from "../../src/ports/work-tracker.js";

const GOV = { owner: "acme", name: "acme-gov" };
const API = { owner: "acme", name: "api" };
const X: ProjectRef = { owner: "acme", number: 7 };
const TRACKING: ProjectRef = { owner: "acme", number: 8 };    // an auto-add board: no anchor, not governed
const OTHER_ORG: ProjectRef = { owner: "oss", number: 14 };

interface World {
  tracker: MemoryWorkTracker;
  deps: StartFromIssuesDeps;
  calls: string[];
  out: string[];
  answers: string[];
}

function world(opts: { writable?: number[]; governed?: number[]; prompts?: string[]; me?: string } = {}): World {
  const tracker = createMemoryWorkTracker({ projects: [{ ref: X, title: "PRJ-7 · billing" }, { ref: TRACKING, title: "tracking" }, { ref: OTHER_ORG, title: "oss" }], ...(opts.me ? { me: opts.me } : {}) });
  const vcs = createMemoryVcs({ repos: [GOV, API].map((repo) => ({ repo, defaultBranch: "main", branches: { main: "abc" } })), identity: { login: "alice", kind: "human" } });
  const env: ProjectEnv = { tracker, vcs, owner: "acme", govRepo: GOV, defaultCodeBranch: "dev" };
  const calls: string[] = [];
  const out: string[] = [];
  const answers = [...(opts.prompts ?? [])];
  const governed = new Set(opts.governed ?? [7]);
  const writable = new Set(opts.writable ?? [7]);
  const deps: StartFromIssuesDeps = {
    tracker,
    org: "acme",
    governedOwners: (b) => (b.owner === "acme" && (governed.has(b.number) || b.number > 100) ? ["bob"] : null),
    canWriteBoard: (n) => writable.has(n) || n > 100,      // new boards are the invoker's
    createProject: (req) => createGovProject(env, req),
    boardReady: async () => true,
    openProject: async ({ boardNumber, seed, launch }) => {
      calls.push(`open #${boardNumber}${seed ? " seed" : ""}${launch ? " launch" : ""}`);
      return { code: 0, projectDir: `/work/PRJ-${boardNumber}` };
    },
    runTask: async (dir, urls) => { calls.push(`task ${dir} ${urls.map((u) => u.split("/").pop()).join(",")}`); return 0; },
    print: (l) => out.push(l),
    prompt: async (q) => { out.push(`? ${q}`); return answers.shift() ?? ""; },
  };
  return { tracker, deps, calls, out, answers };
}

async function issue(w: World, title: string, onto: ProjectRef[] = [], labels: string[] = [], assignee = "alice"): Promise<string> {
  const r = await w.tracker.create(API, { title, body: "", assignee, labels }, onto);
  if (!r.ok) throw new Error(r.reason);
  return r.value.url;
}

describe("gov work <issue-ref> — executor (gadf#479)", () => {
  it("routes into the board that holds the issues: set up, task, then launch — in that order, no confirmation", async () => {
    const w = world();
    await issue(w, "a", [X]); await issue(w, "b", [X]);
    const code = await startFromIssues(w.deps, { refs: "api#1,api#2", interactive: false });
    expect(code).to.equal(0);
    expect(w.calls).to.deep.equal(["open #7", "task /work/PRJ-7 1,2", "open #7 launch"]);
  });

  it("--no-launch stops after the task", async () => {
    const w = world();
    await issue(w, "a", [X]);
    expect(await startFromIssues(w.deps, { refs: "api#1", interactive: false, noLaunch: true })).to.equal(0);
    expect(w.calls).to.deep.equal(["open #7", "task /work/PRJ-7 1"]);
  });

  it("creates a project for issues on no governed board — tracking and other-org boards do not count (D1·9)", async () => {
    const w = world();
    const url = await issue(w, "Fix login", [TRACKING, OTHER_ORG]);
    const code = await startFromIssues(w.deps, { refs: "api#1", interactive: false, yes: true });
    expect(code).to.equal(0);
    const on = await w.tracker.projectsOf!({ url });
    const nums = on.ok ? on.value.map((b) => b.number) : [];
    expect(nums, "the tracking boards are left alone; the new board holds it").to.include.members([8, 14]);
    const created = nums.find((n) => n !== 8 && n !== 14)!;
    expect(w.calls).to.deep.equal([`open #${created} seed`, `task /work/PRJ-${created} 1`, `open #${created} launch`]);
    expect(w.out.join("\n")).to.contain("Project: api-1-fix-login");
  });

  it("the new project's anchor carries the from-issues label, so gov merge can offer the close (slice 4)", async () => {
    const w = world();
    await issue(w, "Fix login");
    await startFromIssues(w.deps, { refs: "api#1", interactive: false, yes: true });
    const all = await w.tracker.search({ labels: [STARTED_FROM_ISSUES_LABEL] });
    expect(all.ok && all.value.map((i) => i.title)).to.deep.equal(["api-1-fix-login: project scope & anchor"]);
  });

  it("the issue stands in for its repository — no placeholder 'work in api' item is created", async () => {
    const w = world();
    await issue(w, "Fix login");
    await startFromIssues(w.deps, { refs: "api#1", interactive: false, yes: true });
    const all = await w.tracker.search({});
    const titles = all.ok ? all.value.map((i) => i.title) : [];
    expect(titles.some((t) => t.includes("work in api"))).to.equal(false);
    expect(titles.some((t) => t.endsWith("project scope & anchor"))).to.equal(true);
  });

  it("a mixed group: new project, and the issue MOVES off its old governed board (Q1 → a)", async () => {
    const w = world();
    const onX = await issue(w, "a", [X]);
    await issue(w, "b");
    expect(await startFromIssues(w.deps, { refs: "api#1,api#2", interactive: false, yes: true })).to.equal(0);
    const on = await w.tracker.projectsOf!({ url: onX });
    expect(on.ok && on.value.some((b) => b.number === 7)).to.equal(false);
    expect(on.ok && on.value.length).to.equal(1);
    expect(w.out.join("\n")).to.contain("Moved:   api#1 off board acme#7");
  });

  it("without a terminal and without --yes, a create writes NOTHING and names --yes", async () => {
    const w = world();
    await issue(w, "a");
    expect(await startFromIssues(w.deps, { refs: "api#1", interactive: false })).to.equal(2);
    const all = await w.tracker.search({});
    expect(all.ok && all.value.length, "only the issue itself").to.equal(1);
    expect(w.out.join("\n")).to.contain("--yes");
    expect(w.calls).to.deep.equal([]);
  });

  it("asks before creating; 'r' renames, then 'y' creates under the new name", async () => {
    const w = world({ prompts: ["r", "Login fixes", "y"] });
    await issue(w, "a");
    expect(await startFromIssues(w.deps, { refs: "api#1", interactive: true })).to.equal(0);
    expect(w.out.join("\n")).to.contain("Project: Login fixes");
    const all = await w.tracker.search({});
    expect(all.ok && all.value.some((i) => i.title === "Login fixes: project scope & anchor")).to.equal(true);
  });

  it("'n' at the confirmation creates nothing", async () => {
    const w = world({ prompts: ["n"] });
    await issue(w, "a");
    expect(await startFromIssues(w.deps, { refs: "api#1", interactive: true })).to.equal(1);
    expect(w.calls).to.deep.equal([]);
  });

  it("stops, naming the owners, when the issues' board is one the invoker cannot write", async () => {
    const w = world({ writable: [] });
    await issue(w, "a", [X]);
    expect(await startFromIssues(w.deps, { refs: "api#1", interactive: false })).to.equal(1);
    expect(w.out.join("\n")).to.contain("owners of acme#7: @bob");
    expect(w.calls).to.deep.equal([]);
  });

  it("refuses text that is not an issue reference (exit 2), and an issue it cannot read (exit 1)", async () => {
    const w = world();
    expect(await startFromIssues(w.deps, { refs: "api#1,banana", interactive: false })).to.equal(2);
    expect(await startFromIssues(w.deps, { refs: "api#99", interactive: false })).to.equal(1);
    expect(w.out.join("\n")).to.contain("could not read");
  });

  it("a failed task is reported with the command to finish, and no agent is launched", async () => {
    const w = world();
    await issue(w, "a", [X]);
    w.deps = { ...w.deps, runTask: async () => 1 };
    expect(await startFromIssues(w.deps, { refs: "api#1", interactive: false })).to.equal(1);
    expect(w.calls).to.deep.equal(["open #7"]);
    expect(w.out.join("\n")).to.contain("gov task did not finish");
  });
});

describe("gov work --issues / --parent / --pick — naming a group (gadf#479 slice 3)", () => {
  it("--issues: lists what the query found, then confirms before starting the task on the board that holds them", async () => {
    const w = world({ prompts: ["y"] });
    await issue(w, "a", [X], ["bug"]); await issue(w, "b", [X], ["bug"]); await issue(w, "c", [X]);
    expect(await startFromIssues(w.deps, { query: "label:bug", interactive: true })).to.equal(0);
    const out = w.out.join("\n");
    expect(out).to.contain("2 open issue(s) match label:bug");
    expect(out).to.contain("• api#1  a");
    expect(out).to.contain("? Start work on these 2 issue(s) there?");
    expect(w.calls).to.deep.equal(["open #7", "task /work/PRJ-7 1,2", "open #7 launch"]);
  });

  it("--issues without a terminal or --yes starts nothing; with --yes it does", async () => {
    const w = world();
    await issue(w, "a", [X], ["bug"]);
    expect(await startFromIssues(w.deps, { query: "label:bug", interactive: false })).to.equal(2);
    expect(w.calls).to.deep.equal([]);
    expect(await startFromIssues(w.deps, { query: "label:bug", interactive: false, yes: true })).to.equal(0);
    expect(w.calls[0]).to.equal("open #7");
  });

  it("--issues on the create path asks ONCE — the create confirmation lists the issues", async () => {
    const w = world({ prompts: ["y"] });
    await issue(w, "Fix login", [], ["bug"]);
    expect(await startFromIssues(w.deps, { query: "label:bug", interactive: true })).to.equal(0);
    expect(w.out.filter((l) => l.startsWith("? "))).to.deep.equal(["? Create this project? [y]es / [n]o / [r]ename: "]);
  });

  it("--issues: no match is exit 1; more than the cap is exit 2 (narrow it) — nothing is written either way", async () => {
    const w = world();
    expect(await startFromIssues(w.deps, { query: "label:nothing", interactive: false, yes: true })).to.equal(1);
    expect(w.out.join("\n")).to.contain("No open issues match: label:nothing");
    for (let i = 0; i <= MAX_GROUP; i++) await issue(w, `t${i}`, [], ["many"]);
    expect(await startFromIssues(w.deps, { query: "label:many", interactive: false, yes: true })).to.equal(2);
    expect(w.out.join("\n")).to.contain(`${MAX_GROUP + 1} issues match — gov starts at most ${MAX_GROUP} at once`);
    expect(w.calls).to.deep.equal([]);
  });

  it("--parent: its OPEN sub-issues, closed ones counted and left out; the project is named after the parent", async () => {
    const w = world();
    const parent = await issue(w, "Checkout revamp");
    const k1 = await issue(w, "cart"), k2 = await issue(w, "pay"), k3 = await issue(w, "old");
    for (const k of [k1, k2, k3]) w.tracker.setParent({ url: k }, { url: parent });
    w.tracker.closeItem({ url: k3 });
    expect(await startFromIssues(w.deps, { parent: "api#1", interactive: false, yes: true })).to.equal(0);
    const out = w.out.join("\n");
    expect(out).to.contain("api#1 (Checkout revamp) has 2 open sub-issue(s) — 1 closed, left out");
    expect(out).to.contain("Project: api-1-checkout-revamp");
    const created = Number(/open #(\d+) seed/.exec(w.calls[0]!)![1]);
    expect(w.calls[1]).to.equal(`task /work/PRJ-${created} 2,3`);
  });

  it("--parent: none open is exit 1; a parent that is not a reference is exit 2", async () => {
    const w = world();
    await issue(w, "lonely");
    expect(await startFromIssues(w.deps, { parent: "api#1", interactive: false, yes: true })).to.equal(1);
    expect(w.out.join("\n")).to.contain("api#1 has no open sub-issues.");
    expect(await startFromIssues(w.deps, { parent: "banana", interactive: false, yes: true })).to.equal(2);
  });

  it("--pick: lists the invoker's open issues newest first, re-asks on a bad answer, starts what was picked", async () => {
    const w = world({ me: "alice", prompts: ["9", "1,3", "y"] });
    await issue(w, "oldest"); await issue(w, "someone else's", [], [], "bob"); await issue(w, "middle"); await issue(w, "newest");
    expect(await startFromIssues(w.deps, { pick: true, interactive: true })).to.equal(0);
    const out = w.out.join("\n");
    expect(out).to.contain(" 1. api#4  newest");
    expect(out).to.not.contain("someone else's");
    expect(out).to.contain("Numbers from 1 to 3");
    const created = Number(/open #(\d+) seed/.exec(w.calls[0]!)![1]);
    expect(w.calls[1], "newest (#4) and oldest (#1), in the order shown").to.equal(`task /work/PRJ-${created} 4,1`);
  });

  it("--pick: needs a terminal (exit 2); Enter cancels (exit 1); nothing assigned is exit 1", async () => {
    const w = world({ me: "alice", prompts: [""] });
    await issue(w, "a");
    expect(await startFromIssues(w.deps, { pick: true, interactive: false })).to.equal(2);
    expect(await startFromIssues(w.deps, { pick: true, interactive: true })).to.equal(1);
    const nobody = world({ me: "carol" });
    await issue(nobody, "a");
    expect(await startFromIssues(nobody.deps, { pick: true, interactive: true })).to.equal(1);
    expect(nobody.out.join("\n")).to.contain("No open issues in acme are assigned to you");
    expect([...w.calls, ...nobody.calls]).to.deep.equal([]);
  });

  it("naming the issues two ways at once is a usage error", async () => {
    const w = world();
    expect(await startFromIssues(w.deps, { refs: "api#1", pick: true, interactive: true })).to.equal(2);
    expect(await startFromIssues(w.deps, { interactive: true })).to.equal(2);
  });

  it("a tracker without the method says so and writes nothing — gov never falls back to GitHub", async () => {
    const w = world();
    await issue(w, "a", [], ["bug"]);
    const { findItems: _f, childrenOf: _c, assignedToMe: _a, ...bare } = w.tracker;
    w.deps = { ...w.deps, tracker: bare };
    for (const o of [{ query: "label:bug" }, { parent: "api#1" }, { pick: true }]) {
      expect(await startFromIssues(w.deps, { ...o, interactive: true, yes: true })).to.equal(1);
    }
    expect(w.out.filter((l) => l.startsWith("This work tracker cannot"))).to.have.length(3);
  });

  it("the positional is never a flag's value — `--issues 'label:bug'` is not a project pattern", () => {
    expect(workPositional(["--issues", "label:bug"])).to.equal(undefined);
    expect(workPositional(["--name", "x", "api#1"])).to.equal("api#1");
    expect(workPositional(["PRJ-43-billing", "--agent", "claude"])).to.equal("PRJ-43-billing");
    expect(workPositional(["--issues=label:bug", "--yes"])).to.equal(undefined);
  });
});
