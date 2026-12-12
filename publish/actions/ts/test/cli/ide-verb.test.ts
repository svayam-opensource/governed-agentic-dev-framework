// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov ide` — the JSON contract IDE plugins read (PRJ-121 F197; Policy Owner, 2026-12-02).
 *
 * Every plugin parses these shapes, so a field renamed here breaks VS Code, JetBrains and Eclipse at once. The
 * tests pin each call's shape, the `"contract": 1` on every answer (errors included), and the one refusal the
 * ruling made non-negotiable: a project nobody has started is never started without `--seed`.
 */
import { expect } from "chai";
import fsNode from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IDE_CONTRACT, exactProjectPattern, ideAgents, ideJson, ideOpen, ideProjects, ideStatus, parseIdeArgs, type IdeResult,
} from "../../src/cli/ide-verb.js";
import { seedConsent, type WorkFlowDeps } from "../../src/cli/work-flow.js";
import type { Projects } from "../../src/lifecycle/project-list.js";
import type { AnchorCreator, AnchorInfo } from "../../src/lifecycle/anchor.js";
import type { Fs } from "../../src/lifecycle/fs-io.js";
import { COMMAND_SPECS } from "../../src/cli/help-spec.js";
import { px } from "../helpers/paths.js";

const projects = (boards: Array<{ number: number; title: string }>): Projects => ({
  listBoards: () => boards.map((b) => ({ number: b.number, title: b.title, url: `https://github.com/orgs/Acme/projects/${b.number}`, closed: false })),
});
const anchorFor = (byNum: Record<number, string[]>): AnchorCreator => ({
  createAnchorIssue: () => null, setState: () => true, setAssignee: () => true,
  find: (ref) => (byNum[ref.number] ? ({ url: "u#1", number: 1, labels: [], assignees: byNum[ref.number] } as AnchorInfo) : null),
});
const fsWith = (paths: string[], written: string[] = []): Fs => ({
  pathExists: (p) => paths.some((x) => x === px(p) || x.startsWith(px(p) + "/")),
  readFile: () => null, writeFile: (p) => { written.push(px(p)); }, mkdirp() {}, rm() {}, readdir: () => [],
});

function deps(over: Partial<WorkFlowDeps> = {}): { deps: WorkFlowDeps; ran: string[][]; launched: string[]; asked: string[] } {
  const ran: string[][] = []; const launched: string[] = []; const asked: string[] = [];
  const base: WorkFlowDeps = {
    projects: projects([{ number: 7, title: "Alpha" }, { number: 71, title: "Seventy" }, { number: 9, title: "Infra" }]),
    anchor: anchorFor({ 7: ["rk"], 71: ["someone-else"] }),
    fs: fsWith([]),
    config: { githubOrg: "Acme", workspaceRepo: "acme-gov", agentWorkRoot: "/work" },
    me: "rk",
    canWriteBoard: () => true,
    run: (argv) => { ran.push([...argv]); return 0; },
    prompt: async (q) => { asked.push(q); return ""; },
    print: () => {},
    ask: { line: async () => { throw new Error("asked"); }, secret: async () => { throw new Error("asked"); } },
    launch: async (agent) => { launched.push(agent); return 0; },
    approvedAgents: () => [{ id: "claude-code", default: true }, { id: "openai-codex" }],
    hasTool: () => false,
    env: {},
    ...over,
  };
  return { deps: base, ran, launched, asked };
}

/** Every answer, success or error, is one JSON object led by the contract version. */
function json(r: IdeResult): Record<string, unknown> {
  const line = ideJson(r);
  expect(line, "one line").to.not.include("\n");
  const o = JSON.parse(line) as Record<string, unknown>;
  expect(Object.keys(o)[0], "contract comes first").to.equal("contract");
  expect(o.contract).to.equal(IDE_CONTRACT).and.to.equal(1);
  return o;
}

describe("gov ide — arguments (PRJ-121 F197)", () => {
  it("reads each of the four calls", () => {
    expect(parseIdeArgs(["status"])).to.deep.equal({ call: "status" });
    expect(parseIdeArgs(["agents"])).to.deep.equal({ call: "agents" });
    expect(parseIdeArgs(["projects"])).to.deep.equal({ call: "projects", checkAccess: false });
    expect(parseIdeArgs(["projects", "--check-access"])).to.deep.equal({ call: "projects", checkAccess: true });
    expect(parseIdeArgs(["open", "PRJ-7-alpha"])).to.deep.equal({ call: "open", project: "PRJ-7-alpha", seed: false });
    expect(parseIdeArgs(["open", "PRJ-7", "--seed", "--agent=claude-code"])).to.deep.equal({ call: "open", project: "PRJ-7", seed: true, agent: "claude-code" });
    // `--agent <id>` as two words, as `gov work` takes it — the id is not mistaken for a second project.
    expect(parseIdeArgs(["open", "--agent", "openai-codex", "PRJ-7"])).to.deep.equal({ call: "open", project: "PRJ-7", seed: false, agent: "openai-codex" });
  });

  // A usage error a plugin cannot parse reaches it as "gov printed nothing" — so usage is JSON, exit 2.
  for (const bad of [[], ["launch"], ["open"], ["open", "a", "b"], ["status", "--seed"], ["open", "PRJ-7", "--agent"], ["projects", "--agent=x"]]) {
    it(`refuses \`gov ide ${bad.join(" ")}\` as a JSON usage error, exit 2`, () => {
      const r = parseIdeArgs(bad) as IdeResult;
      expect(r.exit).to.equal(2);
      const o = json(r);
      expect(o.ok).to.equal(false);
      expect((o.error as { code: string }).code).to.equal("usage");
      expect((o.error as { fix: string }).fix).to.match(/^gov ide status/);
    });
  }

  it("matches a project id exactly: PRJ-7 is PRJ-7-alpha, never PRJ-71-…", () => {
    const re = new RegExp(exactProjectPattern("PRJ-7"), "i");
    expect(re.test("PRJ-7-alpha")).to.equal(true);
    expect(re.test("PRJ-71-seventy")).to.equal(false);
    expect(new RegExp(exactProjectPattern("PRJ-7-alpha"), "i").test("PRJ-7-alpha")).to.equal(true);
  });
});

describe("gov ide status", () => {
  const okReport = { ok: true, diagnostics: [{ name: "git", status: "ok" as const, detail: "2.45" }] };

  it("names the version, the user, the org and every missing step with the command that fixes it", () => {
    const r = ideStatus({
      govVersion: "2.0.0", login: "rk",
      org: { name: "Acme Inc", githubOrg: "Acme", workspace: "/home/rk/.gov/acme/gov_repo" },
      report: { ok: false, diagnostics: [...okReport.diagnostics, { name: "gh auth", status: "fail", detail: "not signed in" }] },
      plan: { steps: [{ fixes: "gh auth", what: "Sign in to GitHub", why: "gov acts as you", command: ["gh", "auth", "login", "--web"], sudo: false, interactive: true }], manual: [] },
    });
    expect(r.exit).to.equal(0);
    const o = json(r);
    expect(o).to.deep.include({ ok: true, gov: { version: "2.0.0" }, user: { login: "rk" }, ready: false });
    expect(o.org).to.deep.equal({ name: "Acme Inc", githubOrg: "Acme", workspace: "/home/rk/.gov/acme/gov_repo" });
    expect(o.missing).to.deep.equal([{ id: "gh auth", what: "Sign in to GitHub", command: "gh auth login --web", why: "gov acts as you" }]);
    // doctor's own rows, the failing ones only: a sidebar shows what needs doing, not what is fine.
    expect(o.checks).to.deep.equal([{ name: "gh auth", status: "fail", detail: "not signed in" }]);
  });

  // Approved 2026-12-02, point 3: v1 does no org setup — the step says to run `gov` in a terminal.
  it("with no org on this machine, the step is `gov`, in a terminal", () => {
    const o = json(ideStatus({ govVersion: "2.0.0", login: null, org: null, report: okReport, plan: { steps: [], manual: [] } }));
    expect(o.user).to.equal(null);
    expect(o.org).to.equal(null);
    expect(o.ready).to.equal(false);
    expect(o.missing).to.deep.equal([{ id: "org", what: "Set up your organization on this machine (adopt it, or join it)", command: "gov",
      why: "Adopting or joining asks questions only you can answer, so it happens in a terminal, not in the IDE." }]);
  });

  it("is ready when nothing is missing and doctor found no failure", () => {
    const o = json(ideStatus({ govVersion: "2.0.0", login: "rk", org: { name: null, githubOrg: "Acme", workspace: "/w" }, report: okReport, plan: { steps: [], manual: [] } }));
    expect(o.ready).to.equal(true);
    expect(o.missing).to.deep.equal([]);
    expect(o.checks).to.deep.equal([]);
  });
});

describe("gov ide projects", () => {
  it("lists every open board: started or not, cloned here or not, and the access that costs nothing to know", () => {
    let asked = 0;
    const { deps: d } = deps({ fs: fsWith(["/work/PRJ-7-alpha", "/work/PRJ-7-alpha/acme-gov/.git"]), canWriteBoard: () => { asked++; return true; } });
    const r = ideProjects(d, { checkAccess: false });
    expect(r.exit).to.equal(0);
    const o = json(r);
    expect(o.ok).to.equal(true);
    expect(o.org).to.equal("Acme");
    const list = o.projects as Array<Record<string, unknown>>;
    expect(list.map((p) => p.id)).to.deep.equal(["PRJ-71-seventy", "PRJ-9-infra", "PRJ-7-alpha"]);
    const alpha = list.find((p) => p.id === "PRJ-7-alpha")!;
    expect(alpha).to.deep.include({ boardNumber: 7, title: "Alpha", started: true, cloned: true, access: "assigned" });
    expect(px(alpha.projectDir as string)).to.equal("/work/PRJ-7-alpha");
    expect(list.find((p) => p.id === "PRJ-9-infra")).to.deep.include({ started: false, status: "not started", cloned: false, projectDir: null, access: "unchecked" });
    expect(list.find((p) => p.id === "PRJ-71-seventy")).to.deep.include({ started: true, access: "unchecked" });
    expect(asked, "no per-board access call unless asked for").to.equal(0);
  });

  it("--check-access asks GitHub for the boards you are not assigned to — and only those", () => {
    const checked: number[] = [];
    const { deps: d } = deps({ canWriteBoard: (n) => { checked.push(n); return n !== 9; } });
    const list = json(ideProjects(d, { checkAccess: true })).projects as Array<Record<string, unknown>>;
    expect(checked.sort()).to.deep.equal([71, 9].sort());
    expect(list.find((p) => p.id === "PRJ-9-infra")!.access).to.equal("none");
    expect(list.find((p) => p.id === "PRJ-71-seventy")!.access).to.equal("write");
  });

  it("says GitHub did not answer as a JSON error, not as an empty list", () => {
    const { deps: d } = deps({ projects: { listBoards: () => [], lastFailure: () => "API rate limit exceeded" } });
    const r = ideProjects(d, { checkAccess: false });
    expect(r.exit).to.equal(1);
    expect(json(r)).to.deep.include({ ok: false, error: { code: "github-unreachable", message: "GitHub did not answer: API rate limit exceeded", fix: "gh api user" } });
  });
});

describe("gov ide agents", () => {
  it("lists the org's approved agents with each IDE variant spelled out", () => {
    const o = json(ideAgents({ approved: [{ id: "claude-code", default: true }, { id: "openai-codex" }], hasTool: (c) => c === "code", env: {} }));
    expect(o).to.deep.include({ ok: true, source: "org", default: "claude-code", unknown: [] });
    const agents = o.agents as Array<Record<string, unknown>>;
    expect(agents.map((a) => a.id)).to.deep.equal(["claude-code", "openai-codex"]);
    const claude = agents[0]!;
    expect(claude).to.deep.include({ tool: "Claude Code", default: true, runnable: true, harnessFile: "CLAUDE.md" });
    const ext = (claude.variants as Array<Record<string, unknown>>).find((v) => v.kind === "extension")!;
    expect(ext).to.deep.include({ extensionId: "anthropic.claude-code", hosts: ["code", "cursor", "windsurf"], host: "code", installed: false });
  });

  it("says structure-only as a state, with no agents", () => {
    expect(json(ideAgents({ approved: [], hasTool: () => false, env: {} }))).to.deep.include({ ok: true, source: "structure-only", default: null, agents: [] });
  });

  it("says when the framework's list stands in for an org that has not chosen", () => {
    expect(json(ideAgents({ approved: null, hasTool: () => false, env: {} })).source).to.equal("framework-default");
  });
});

describe("gov ide open — `gov work --project … --no-launch`, answered as JSON", () => {
  const ready = ["/work/PRJ-7-alpha", "/work/PRJ-7-alpha/acme-gov/.git"];

  it("joins a started project and answers with its folder, the agent and the kickoff prompt", async () => {
    const { deps: d, ran, launched, asked } = deps();
    const r = await ideOpen(d, { project: "PRJ-7", seed: false });
    const o = json(r);
    expect(r.exit, JSON.stringify(o)).to.equal(0);
    expect(ran.map((a) => a[0]), "joined, not seeded").to.deep.equal(["join"]);
    expect(launched, "the IDE opens the agent, gov does not").to.deep.equal([]);
    expect(asked, "and nothing was asked").to.deep.equal([]);
    expect(o).to.deep.include({ ok: true, project: "PRJ-7-alpha", setUp: "joined", agent: { id: "claude-code", tool: "Claude Code", source: "org-default" } });
    expect(px(o.projectDir as string)).to.equal("/work/PRJ-7-alpha");
    expect(o.kickoffPrompt).to.match(/^Run the session-start protocol for PRJ-7-alpha now/);
  });

  it("opens a project already here without cloning, and takes the agent named", async () => {
    const written: string[] = [];
    const { deps: d, ran } = deps({ fs: fsWith(ready, written) });
    const o = json(await ideOpen(d, { project: "PRJ-7-alpha", seed: false, agent: "openai-codex" }));
    expect(ran).to.deep.equal([]);
    expect(o).to.deep.include({ ok: true, setUp: "already-here", agent: { id: "openai-codex", tool: "OpenAI Codex", source: "named" } });
    expect(written.some((f) => f.includes("PRJ-7-alpha")), "remembered as last used, as a `gov work` launch is").to.equal(true);
  });

  // THE RULING (2026-12-02, point 2): starting is org-visible, so it needs --seed — which a plugin passes only
  // after showing the consent. Never seeded silently.
  it("refuses to START a project nobody has started without --seed — a JSON error that says why", async () => {
    const { deps: d, ran, asked } = deps();
    const r = await ideOpen(d, { project: "PRJ-9", seed: false });
    expect(r.exit).to.equal(1);
    const o = json(r);
    expect(o.ok).to.equal(false);
    expect(o.project).to.equal("PRJ-9-infra");
    const err = o.error as { code: string; message: string; fix: string };
    expect(err.code).to.equal("needs-seed");
    expect(err.message).to.match(/visible to your whole organization/).and.to.match(/--seed/);
    expect(err.fix).to.equal("gov ide open PRJ-9-infra --seed");
    // F197 ruling: the words the person sees come from gov — the same ones `gov work` asks with.
    expect((err as { consent?: unknown }).consent).to.deep.equal(seedConsent("PRJ-9-infra"));
    expect(seedConsent("PRJ-9-infra").text).to.match(/visible to your whole organization/);
    expect(ran.map((a) => a[0]), "nothing was seeded").to.not.include("seed");
    expect(asked, "and nobody was asked in its place").to.deep.equal([]);
  });

  it("with --seed, starts it — through `gov seed`, as `gov work --seed` does", async () => {
    const { deps: d, ran } = deps();
    const o = json(await ideOpen(d, { project: "PRJ-9", seed: true }));
    expect(ran[0]?.[0]).to.equal("seed");
    expect(o).to.deep.include({ ok: true, project: "PRJ-9-infra", setUp: "seeded" });
  });

  it("refuses an agent the org has not authorized BEFORE anything is set up (GOV-FRM-461), exit 2", async () => {
    const { deps: d, ran } = deps();
    const r = await ideOpen(d, { project: "PRJ-9", seed: true, agent: "aider" });
    expect(r.exit).to.equal(2);
    expect((json(r).error as { code: string }).code).to.equal("agent-not-authorized");
    expect(ran, "no seed, no join").to.deep.equal([]);
  });

  it("refuses an agent gov does not know, exit 2", async () => {
    const r = await ideOpen(deps().deps, { project: "PRJ-7", seed: false, agent: "no-such-agent" });
    expect(r.exit).to.equal(2);
    expect((json(r).error as { code: string }).code).to.equal("unknown-agent");
  });

  it("does not hand over a project whose agent would start with no instructions in it", async () => {
    const { deps: d } = deps({ fs: fsWith(ready) });
    const r = await ideOpen(d, { project: "PRJ-7", seed: false }, { verifyHarness: (dir, rel) => ({ ok: false, at: `${dir}/${rel}`, why: "the file is not there" }) });
    expect(r.exit).to.equal(1);
    expect((json(r).error as { code: string; fix: string })).to.deep.include({ code: "harness-missing", fix: "gov upgrade" });
  });

  it("no board access is a JSON error, from `gov work`'s own write gate", async () => {
    const { deps: d } = deps({ canWriteBoard: () => false });
    const r = await ideOpen(d, { project: "PRJ-71", seed: false });
    expect(r.exit).to.equal(1);
    expect((json(r).error as { code: string }).code).to.equal("no-access");
  });

  it("an unknown project is a JSON error that points at `gov ide projects`", async () => {
    const r = await ideOpen(deps().deps, { project: "PRJ-404", seed: false });
    expect(r.exit).to.equal(1);
    expect(json(r)).to.deep.include({ ok: false, error: { code: "no-such-project", message: "No open project matches 'PRJ-404'.", fix: "gov ide projects" } });
  });

  it("an org with more than one agent and no default answers agent: null — the plugin asks the person", async () => {
    const { deps: d } = deps({ fs: fsWith(ready), approvedAgents: () => [{ id: "claude-code" }, { id: "openai-codex" }] });
    expect(json(await ideOpen(d, { project: "PRJ-7", seed: false })).agent).to.equal(null);
  });
});

describe("gov ide — wiring", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = (rel: string): string => fsNode.readFileSync(path.join(here, "../..", rel), "utf8");

  // First run, the set-up breadcrumb and the context banner may each print or ASK; a plugin has no terminal.
  it("is routed before first run and the context banner", () => {
    const bin = src("src/cli/bin.ts");
    const ide = bin.indexOf('if (argv[0] === "ide") return runIde(argv)');
    expect(ide).to.be.greaterThan(0);
    expect(ide).to.be.lessThan(bin.indexOf("runFirstRunIfNeeded()"));
    expect(ide).to.be.lessThan(bin.indexOf("confirmContextOrBail(argv)"));
  });

  it("has a help page with USAGE, EXAMPLES, CHANGES and EXIT", () => {
    const spec = COMMAND_SPECS.find((c) => c.name === "ide");
    expect(spec?.usage).to.match(/status \| projects/);
    expect(spec?.examples.length).to.be.greaterThan(1);
    expect(spec?.changes).to.match(/never starts an agent/);
    expect(spec?.exit?.length).to.be.greaterThan(0);
  });
});
