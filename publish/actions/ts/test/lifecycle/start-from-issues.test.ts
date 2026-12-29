// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov work <issue-ref>[,…]` — the plan (gadf#479, PRJ-143 decisions D1). Pure: route into the one board that
 * holds every issue, else create a new project (moving issues off other boards), else stop with nothing created.
 * Tracker-neutral (D1·8): references are read by the tracker's port, repos come from `codeReposOf`.
 */
import { expect } from "chai";
import {
  deriveProjectName, describePlan, looksLikeIssueRefs, MAX_DERIVED_NAME, parseIssueList, planStart,
  type IssueFacts, type ItemRefParser,
} from "../../src/project/start-from-issues.js";
import { githubRepoOf, parseGithubItemRef } from "../../src/adapters/github/item-ref.js";
import { createMemoryWorkTracker } from "../../src/adapters/memory/work-tracker.js";
import type { ProjectRef } from "../../src/ports/work-tracker.js";
import type { RepoRef } from "../../src/ports/vcs.js";

const X: ProjectRef = { owner: "acme", number: 7 };
const Y: ProjectRef = { owner: "acme", number: 9 };
const all = (): boolean => true;
const only = (...ok: ProjectRef[]) => (b: ProjectRef): boolean => ok.some((o) => o.owner === b.owner && o.number === b.number);

function issue(repo: string, n: number, boards: ProjectRef[] = [], state: "open" | "closed" = "open", title = `Issue ${n}`): IssueFacts {
  const [owner, name] = repo.includes("/") ? repo.split("/") as [string, string] : ["acme", repo];
  return { ref: { url: `https://github.com/${owner}/${name}/issues/${n}` }, short: `${name}#${n}`, title, state, boards, repos: [{ owner, name }] };
}

describe("start from issues — GitHub references (adapter)", () => {
  it("reads a URL, owner/repo#n and repo#n (in the default owner)", () => {
    expect(parseGithubItemRef("https://github.com/acme/api/issues/12", "x")).to.deep.equal({ ref: { url: "https://github.com/acme/api/issues/12" }, short: "api#12" });
    expect(parseGithubItemRef("https://github.com/acme/api/issues/12#issuecomment-1", "x")?.short).to.equal("api#12");
    expect(parseGithubItemRef("other/web#3", "acme")?.ref.url).to.equal("https://github.com/other/web/issues/3");
    expect(parseGithubItemRef("api#4", "acme")?.ref.url).to.equal("https://github.com/acme/api/issues/4");
  });

  it("refuses a bare #n, a pull request URL, #0 and a project id", () => {
    for (const t of ["#12", "https://github.com/acme/api/pull/12", "api#0", "PRJ-43-billing"]) expect(parseGithubItemRef(t, "acme"), t).to.equal(null);
  });

  it("an issue's code repository is its own", () => {
    expect(githubRepoOf({ url: "https://github.com/acme/api/issues/12" })).to.deep.equal({ owner: "acme", name: "api" });
    expect(githubRepoOf({ url: "PAY-12" })).to.equal(null);
  });
});

describe("start from issues — reading a list, through whichever tracker's parser", () => {
  it("de-duplicates the same issue named two ways, and names what did not parse", () => {
    const r = parseIssueList("api#1, https://github.com/acme/api/issues/1 ,acme/api#2, nonsense", parseGithubItemRef, "acme");
    expect(r.refs.map((i) => i.short)).to.deep.equal(["api#1", "api#2"]);
    expect(r.bad).to.deep.equal(["nonsense"]);
  });

  it("tells issue references from a project id", () => {
    expect(looksLikeIssueRefs("api#1,api#2", parseGithubItemRef, "acme")).to.equal(true);
    expect(looksLikeIssueRefs("PRJ-43-billing", parseGithubItemRef, "acme")).to.equal(false);
    expect(looksLikeIssueRefs("", parseGithubItemRef, "acme")).to.equal(false);
  });

  it("is tracker-neutral: a Jira-shaped parser and repos from mapping drive the same plan", () => {
    const jira: ItemRefParser = (t) => (/^[A-Z][A-Z0-9]+-\d+$/.test(t.trim()) ? { ref: { url: `https://acme.atlassian.net/browse/${t.trim()}` }, short: t.trim() } : null);
    const { refs } = parseIssueList("PAY-12,PAY-13", jira, "");
    expect(looksLikeIssueRefs("PAY-12", jira, "")).to.equal(true);
    const svc: RepoRef = { owner: "acme", name: "payments-svc" };
    const facts: IssueFacts[] = refs.map((r) => ({ ref: r.ref, short: r.short, title: "Refund rounding", state: "open", boards: [], repos: [svc] }));
    const p = planStart(facts, { canWrite: all });
    expect(p.kind).to.equal("create");
    if (p.kind !== "create") return;
    expect(p.name).to.equal("pay-12-refund-rounding");
    expect(p.repos).to.deep.equal([svc]);
  });
});

describe("start from issues — the derived name", () => {
  it("is <short-ref>-<title-slug>, cut at a word boundary", () => {
    expect(deriveProjectName(issue("api", 12, [], "open", "Fix login on Safari"))).to.equal("api-12-fix-login-on-safari");
    const long = deriveProjectName(issue("api", 12, [], "open", "a very long title that goes on and on well past any sensible project id"));
    expect(long.length).to.be.at.most(MAX_DERIVED_NAME);
    expect(long.endsWith("-")).to.equal(false);
    expect(long.startsWith("api-12-a-very")).to.equal(true);
  });
});

describe("start from issues — the plan", () => {
  it("routes into the one board that holds every issue", () => {
    const p = planStart([issue("api", 1, [X]), issue("web", 2, [X])], { canWrite: all });
    expect(p.kind).to.equal("route");
    if (p.kind === "route") expect(p.board).to.deep.equal(X);
  });

  it("stops, naming the board, when the invoker cannot write the board that holds them", () => {
    const p = planStart([issue("api", 1, [X])], { canWrite: () => false });
    expect(p).to.include({ kind: "stop", reason: "not-authorized" });
    if (p.kind === "stop") expect(p.boards).to.deep.equal([X]);
  });

  it("creates a project when no board holds them — linking each repo once, in order", () => {
    const p = planStart([issue("api", 1, [], "open", "Fix login"), issue("other/web", 2), issue("api", 3)], { canWrite: all });
    expect(p.kind).to.equal("create");
    if (p.kind !== "create") return;
    expect(p.name).to.equal("api-1-fix-login");
    expect(p.repos).to.deep.equal([{ owner: "acme", name: "api" }, { owner: "other", name: "web" }]);
    expect(p.moves).to.deep.equal([]);
  });

  it("honours a chosen name", () => {
    const p = planStart([issue("api", 1)], { canWrite: all, name: "  Login fixes " });
    expect(p.kind === "create" && p.name).to.equal("Login fixes");
  });

  it("a mixed group creates a new project and MOVES issues off their boards (Q1 → a)", () => {
    const p = planStart([issue("api", 1, [X]), issue("api", 2), issue("api", 3, [Y])], { canWrite: all });
    expect(p.kind).to.equal("create");
    if (p.kind !== "create") return;
    expect(p.moves.map((m) => [m.issue.url.split("/").pop(), m.from.number])).to.deep.equal([["1", 7], ["3", 9]]);
  });

  it("issues spread over two boards, or partly on one, are mixed — not routed", () => {
    expect(planStart([issue("api", 1, [X]), issue("api", 2, [Y])], { canWrite: all }).kind).to.equal("create");
    expect(planStart([issue("api", 1, [X]), issue("api", 2)], { canWrite: all }).kind).to.equal("create");
  });

  it("stops before creating anything when a move needs a board the invoker cannot write", () => {
    const p = planStart([issue("api", 1, [X]), issue("api", 2, [Y])], { canWrite: only(X) });
    expect(p).to.include({ kind: "stop", reason: "not-authorized" });
    if (p.kind === "stop") {
      expect(p.boards).to.deep.equal([Y]);
      expect(p.lines.join("\n")).to.contain("api#2").and.contain("Nothing was created");
    }
  });

  it("stops on closed issues, naming each", () => {
    const p = planStart([issue("api", 1), issue("api", 2, [], "closed")], { canWrite: all });
    expect(p).to.include({ kind: "stop", reason: "closed-issues" });
    if (p.kind === "stop") expect(p.lines.join("\n")).to.contain("api#2");
  });

  it("stops on an empty list, and de-duplicates repeated facts", () => {
    expect(planStart([], { canWrite: all })).to.include({ kind: "stop", reason: "no-issues" });
    const p = planStart([issue("api", 1, [X]), issue("api", 1, [X])], { canWrite: all });
    expect(p.kind === "route" && p.issues.length).to.equal(1);
  });

  it("describes a create plan with its moves, so the person confirms them", () => {
    const facts = [issue("api", 1, [X]), issue("api", 2)];
    const short = (i: { url: string }) => facts.find((f) => f.ref.url === i.url)?.short ?? i.url;
    const text = describePlan(planStart(facts, { canWrite: all }), short).join("\n");
    expect(text).to.contain("Project: api-1-issue-1");
    expect(text).to.contain("api#1 off board acme#7");
  });
});

describe("start from issues — the port methods", () => {
  it("GitHub: replays add/remove history beside projectItems, keeps other owners' boards, drops closed ones", async () => {
    const { projectsFromReply } = await import("../../src/adapters/github/work-tracker.js");
    const p = (owner: string, number: number, closed = false) => ({ owner: { login: owner }, number, closed });
    const got = projectsFromReply({
      projectItems: { nodes: [{ project: p("oss", 14) }] },
      timelineItems: { nodes: [
        { __typename: "AddedToProjectV2Event", project: p("acme", 143) },   // another owner's board — absent from projectItems
        { __typename: "AddedToProjectV2Event", project: p("acme", 5) },
        { __typename: "RemovedFromProjectV2Event", project: p("acme", 5) },  // left again
        { __typename: "AddedToProjectV2Event", project: p("acme", 6, true) }, // closed board: history, not a home
      ] },
    });
    expect(got).to.deep.equal([{ owner: "acme", number: 143 }, { owner: "oss", number: 14 }]);
  });

  it("memory: projectsOf, parseItemRef and codeReposOf", async () => {
    const t = createMemoryWorkTracker({ projects: [{ ref: X, title: "x" }, { ref: Y, title: "y" }] });
    const made = await t.create({ owner: "acme", name: "api" }, { title: "t", body: "", assignee: "alice" }, [X, Y]);
    expect(made.ok).to.equal(true);
    if (!made.ok) return;
    await t.closeProject(Y);
    const on = await t.projectsOf!(made.value);
    expect(on.ok && on.value).to.deep.equal([X]);
    expect(t.parseItemRef!("api#1", "acme")).to.deep.equal({ ref: made.value, short: "api#1" });
    const repos = await t.codeReposOf!(made.value);
    expect(repos.ok && repos.value).to.deep.equal([{ owner: "acme", name: "api" }]);
  });
});

describe("start from issues — naming a group (gadf#479 slice 3)", () => {
  it("parsePickSelection: numbers, ranges, all; null for anything out of range or not a number", async () => {
    const { parsePickSelection } = await import("../../src/project/start-from-issues.js");
    expect(parsePickSelection("1,3-5", 5)).to.deep.equal([0, 2, 3, 4]);
    expect(parsePickSelection(" 3 1 1 ", 3)).to.deep.equal([0, 2]);
    expect(parsePickSelection("all", 2)).to.deep.equal([0, 1]);
    for (const bad of ["", "0", "6", "2-1", "1-9", "x", "1,,y"]) expect(parsePickSelection(bad, 5), bad).to.equal(null);
  });

  it("GitHub: the query is the person's own, plus issue / open / org scope only where it names none", async () => {
    const { scopeGithubQuery } = await import("../../src/adapters/github/find.js");
    expect(scopeGithubQuery("label:bug  milestone:\"v3\"", "acme")).to.equal("label:bug milestone:\"v3\" is:issue is:open org:acme");
    expect(scopeGithubQuery("repo:oss/x is:closed type:issue", "acme")).to.equal("repo:oss/x is:closed type:issue");
    expect(scopeGithubQuery("assignee:@me org:other", "acme")).to.equal("assignee:@me org:other is:issue is:open");
    expect(scopeGithubQuery("-repo:acme/junk label:bug", "acme"), "a negated scope still names one").to.not.contain("org:acme");
  });

  it("GitHub: reply nodes become found items — pull requests and unreadable nodes are dropped; the total is kept", async () => {
    const { foundFromReply } = await import("../../src/adapters/github/find.js");
    const node = (n: number, state = "OPEN", __typename = "Issue") => ({ __typename, url: `https://github.com/acme/api/issues/${n}`, number: n, title: `t${n}`, state, repository: { name: "api", owner: { login: "acme" } } });
    const got = foundFromReply([node(1), node(2, "CLOSED"), node(3, "OPEN", "PullRequest"), null, {}], 57);
    expect(got.total).to.equal(57);
    expect(got.items).to.deep.equal([
      { ref: { url: "https://github.com/acme/api/issues/1" }, short: "api#1", title: "t1", state: "open" },
      { ref: { url: "https://github.com/acme/api/issues/2" }, short: "api#2", title: "t2", state: "closed" },
    ]);
  });

  it("GitHub adapter: the query travels as a GraphQL variable, never spliced into the query text", async () => {
    const { createGithubWorkTracker } = await import("../../src/adapters/github/work-tracker.js");
    const seen: string[][] = [];
    const reply = { data: { search: { issueCount: 1, nodes: [{ __typename: "Issue", url: "https://github.com/acme/api/issues/4", number: 4, title: "x", state: "OPEN", repository: { name: "api", owner: { login: "acme" } } }] } } };
    const t = createGithubWorkTracker({ gh: (args) => { seen.push([...args]); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; } });
    const got = await t.findItems!('label:"x" } evil {', "acme", 500);
    expect(got.ok && got.value.items.map((i) => i.short)).to.deep.equal(["api#4"]);
    const args = seen[0]!;
    const query = args.find((a) => a.startsWith("query="))!;
    expect(query).to.not.contain("evil");
    expect(args).to.include('q=label:"x" } evil { is:issue is:open org:acme');
    expect(args, "one page at most").to.include("n=100");
  });

  it("GitHub adapter: sub-issues of an issue; something that is not an issue fails", async () => {
    const { createGithubWorkTracker } = await import("../../src/adapters/github/work-tracker.js");
    let reply: unknown = { data: { resource: { __typename: "Issue", subIssues: { totalCount: 2, nodes: [{ url: "https://github.com/acme/api/issues/5", number: 5, title: "k", state: "OPEN", repository: { name: "api", owner: { login: "acme" } } }] } } } };
    const t = createGithubWorkTracker({ gh: () => ({ status: 0, stdout: JSON.stringify(reply), stderr: "" }) });
    const got = await t.childrenOf!({ url: "https://github.com/acme/api/issues/1" }, 31);
    expect(got.ok && got.value.total).to.equal(2);
    reply = { data: { resource: { __typename: "PullRequest" } } };
    expect((await t.childrenOf!({ url: "https://github.com/acme/api/pull/1" }, 31)).ok).to.equal(false);
  });

  it("memory: its own little query language, children, and assigned-to-me — enough to prove the seam", async () => {
    const t = createMemoryWorkTracker({ me: "alice" });
    const api = { owner: "acme", name: "api" }, web = { owner: "acme", name: "web" };
    const mk = async (where: RepoRef, title: string, labels: string[] = [], assignee = "alice") => {
      const r = await t.create(where, { title, body: "", assignee, labels });
      if (!r.ok) throw new Error(r.reason);
      return r.value;
    };
    const a = await mk(api, "Fix login", ["bug"]), b = await mk(web, "Login page", ["bug"], "bob"), c = await mk(api, "Docs", []);
    t.closeItem(c);
    const q = async (text: string) => { const r = await t.findItems!(text, "acme", 30); return r.ok ? r.value.items.map((i) => i.short) : r.reason; };
    expect(await q("label:bug")).to.deep.equal(["api#1", "web#1"]);
    expect(await q("label:bug repo:web")).to.deep.equal(["web#1"]);
    expect(await q("login fix")).to.deep.equal(["api#1"]);
    expect(await q("is:closed")).to.deep.equal(["api#2"]);
    const other = await t.findItems!("label:bug", "oss", 30);
    expect(other.ok && other.value.items, "another owner's scope sees none of acme's").to.deep.equal([]);
    const capped = await t.findItems!("label:bug", "acme", 1);
    expect(capped.ok && [capped.value.items.length, capped.value.total]).to.deep.equal([1, 2]);
    t.setParent(b, a);
    const kids = await t.childrenOf!(a, 30);
    expect(kids.ok && kids.value.items.map((i) => i.short)).to.deep.equal(["web#1"]);
    const mine = await t.assignedToMe!("acme", 30);
    expect(mine.ok && mine.value.items.map((i) => i.short), "open, mine, newest first").to.deep.equal(["api#1"]);
  });
});
