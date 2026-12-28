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
