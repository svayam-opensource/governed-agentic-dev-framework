// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov work <issue-ref>[,…]` — the executor (gadf#479 slice 2), against the memory ports. The work flow and
 * `gov task` are recorded calls: what is asserted is the ORDER (set up → task → launch) and what reached the
 * tracker (board, anchor, issues on it, moves).
 */
import { expect } from "chai";
import { startFromIssues, type StartFromIssuesDeps } from "../../src/cli/work-from-issues.js";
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

function world(opts: { writable?: number[]; governed?: number[]; prompts?: string[] } = {}): World {
  const tracker = createMemoryWorkTracker({ projects: [{ ref: X, title: "PRJ-7 · billing" }, { ref: TRACKING, title: "tracking" }, { ref: OTHER_ORG, title: "oss" }] });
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

async function issue(w: World, title: string, onto: ProjectRef[] = []): Promise<string> {
  const r = await w.tracker.create(API, { title, body: "", assignee: "alice" }, onto);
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
