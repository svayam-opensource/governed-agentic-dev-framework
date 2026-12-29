// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The fake gh against the recorded tour (plan T02.4 to T02.6): each shape is run with the argv gov really sent
 * and its reply compared, key by key, with what GitHub answered (the sanitized fixtures from T01). Values differ
 * (ids, times); STRUCTURE and the designed failures must not.
 */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { TEMPLATE_NAMES } from "../../../src/sandbox/fake-gh/project.js";
import type { World } from "../../../src/sandbox/fake-gh/world.js";
import { defaultSeed, golden, goldens, isGraphql, makeSandbox, sameShape, type Sandbox } from "./helpers.js";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/sandbox/fake-gh");

/** The state the tour reaches before most calls: issue 1 (anchor), issue 2 (the task), both on project 3. */
function seedTour(w: World): void {
  defaultSeed(w);
  w.updateRepo("acme", "gov_repo", (r) => {
    r.issues.push(
      { number: 1, title: "Make the policy ours: project scope & anchor", body: "Anchor issue for the project.", state: "OPEN", labels: ["anchor"], assignees: ["sandbox-you"], comments: [], author: "sandbox-you", createdAt: "2026-01-01T00:00:00Z", closedAt: null, nodeId: "I_sandbox_a1" },
      { number: 2, title: "Put our name on the policy", body: "Edit the title page.", state: "OPEN", labels: [], assignees: [], comments: [], author: "sandbox-you", createdAt: "2026-01-01T00:00:01Z", closedAt: null, nodeId: "I_sandbox_a2" },
    );
    r.next = 3;
    return null;
  });
  w.updateProject("acme", 3, (p) => {
    p.items.push({ id: "PVTI_sandbox_s1", repo: "acme/gov_repo", number: 1, kind: "Issue", status: "Todo" });
    p.items.push({ id: "PVTI_sandbox_s2", repo: "acme/gov_repo", number: 2, kind: "Issue", status: "Todo" });
    return null;
  });
}

const parse = (s: string): unknown => JSON.parse(s);

describe("fake gh: identity and repository", () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(seedTour); });
  afterEach(() => sb.clean());

  it("--version", () => {
    const r = sb.run(["--version"]);
    expect(r.code).to.equal(0);
    expect(r.stdout).to.match(/^gh version \d+\.\d+\.\d+ /);
  });
  it("api user --jq .login prints the login and a newline (as recorded)", () => {
    const r = sb.run(["api", "user", "--jq", ".login"]);
    expect(r).to.deep.include({ code: 0, stdout: "sandbox-you\n" });
  });
  it("api user prints a JSON body with no trailing newline", () => {
    const r = sb.run(["api", "user"]);
    expect((parse(r.stdout) as { login: string }).login).to.equal("sandbox-you");
    expect(r.stdout.endsWith("\n")).to.equal(false);
  });
  it("api -i user: HTTP headers, the scopes header, a blank line, then the body", () => {
    const r = sb.run(["api", "-i", "user"]);
    expect(r.stdout).to.match(/^HTTP\/2\.0 200 OK\r\n/);
    expect(r.stdout).to.match(/X-Oauth-Scopes: .*project/i);
    expect(JSON.parse(r.stdout.split("\r\n\r\n")[1]!)).to.have.property("login", "sandbox-you");
  });
  it("api orgs/<org> --jq .login", () => {
    expect(sb.run(["api", "orgs/acme", "--jq", ".login"]).stdout).to.equal("acme\n");
  });
  it("api repos/<o>/<r> carries the permissions gov reads", () => {
    const j = parse(sb.run(["api", "repos/acme/gov_repo"]).stdout) as { permissions: { push: boolean; admin: boolean }; full_name: string };
    expect(j.full_name).to.equal("acme/gov_repo");
    expect(j.permissions).to.include({ push: true, admin: true });
  });
  it("an unknown repository is a 404", () => {
    const r = sb.run(["api", "repos/acme/nope"]);
    expect(r.code).to.equal(1);
    expect(r.stderr).to.equal("gh: Not Found (HTTP 404)\n");
  });
  it("contents --jq length counts the root entries", () => {
    expect(sb.run(["api", "repos/acme/gov_repo/contents", "--jq", "length"]).stdout).to.equal("3\n");
  });
  it("contents of an empty repository: the recorded 404, body on stdout, line on stderr", () => {
    sb.w.updateRepo("acme", "gov_repo", (r) => { r.empty = true; return null; });
    const g = golden((a) => a[1] === "repos/acme/gov_repo/contents" && true, "contents (failing)");
    const failing = goldens().find((x) => x.argv[1]?.endsWith("/contents") && x.exit !== 0)!;
    const r = sb.run(failing.argv);
    expect(r.code).to.equal(failing.exit);
    expect(r.stderr).to.equal(failing.stderr);
    expect(parse(r.stdout)).to.deep.equal(parse(failing.stdout));
    expect(g).to.exist;
  });
});

describe("fake gh: labels and issues", () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(seedTour); });
  afterEach(() => sb.clean());

  it("issue create with a label that does not exist fails exactly as recorded, then works once the label exists", () => {
    const bad = goldens().find((x) => x.argv[0] === "issue" && x.argv[1] === "create" && x.exit !== 0);
    const ok = goldens().find((x) => x.argv[0] === "issue" && x.argv[1] === "create" && x.exit === 0 && x.argv.includes("--label"));
    // the recorded failing call used the 'anchor' label; remove it so the same call fails here too
    sb.w.updateRepo("acme", "gov_repo", (r) => { r.labels = []; return null; });
    const argv = (bad ?? ok)!.argv;
    const r1 = sb.run(argv);
    expect(r1.code).to.equal(1);
    expect(r1.stderr).to.equal("could not add label: 'anchor' not found\n");
    expect(sb.w.repo("acme", "gov_repo")!.issues.length).to.equal(2);
    expect(sb.run(["label", "create", "anchor", "--repo", "acme/gov_repo"]).code).to.equal(0);
    const r2 = sb.run(argv);
    expect(r2.code).to.equal(0);
    expect(r2.stdout).to.equal("https://github.com/acme/gov_repo/issues/3\n");
  });
  it("label create twice: the second says it exists", () => {
    const r = sb.run(["label", "create", "anchor", "--repo", "acme/gov_repo"]);
    expect(r.code).to.equal(1);
    expect(r.stderr).to.match(/already exists/);
  });
  it("issue list --json matches the recorded structure", () => {
    const g = golden((a) => a[0] === "issue" && a[1] === "list", "issue list");
    const r = sb.run(g.argv);
    expect(r.code).to.equal(0);
    expect(sameShape(parse(g.stdout), parse(r.stdout))).to.deep.equal([]);
    expect(parse(r.stdout) as unknown[]).to.have.length(1);
  });
  it("issue list filters by label and state", () => {
    expect(parse(sb.run(["issue", "list", "--repo", "acme/gov_repo", "--state", "all", "--json", "number", "--limit", "100"]).stdout) as unknown[]).to.have.length(2);
    expect(parse(sb.run(["issue", "list", "--repo", "acme/gov_repo", "--label", "anchor", "--json", "number"]).stdout) as unknown[]).to.have.length(1);
    expect(parse(sb.run(["issue", "list", "--repo", "acme/gov_repo", "--state", "closed", "--json", "number"]).stdout) as unknown[]).to.have.length(0);
  });
  it("issue view --json state -q .state prints OPEN", () => {
    const g = golden((a) => a[0] === "issue" && a[1] === "view", "issue view");
    expect(sb.run(g.argv).stdout).to.equal(g.stdout);
  });
  it("issue edit --add-assignee prints the issue URL", () => {
    const g = golden((a) => a[0] === "issue" && a[1] === "edit", "issue edit");
    const r = sb.run(g.argv);
    expect(r.stdout).to.equal(g.stdout);
    expect(sb.w.repo("acme", "gov_repo")!.issues[1]!.assignees).to.deep.equal(["sandbox-you"]);
  });
  it("issue close --comment: the recorded stderr line, and the comment is kept", () => {
    const g = golden((a) => a[0] === "issue" && a[1] === "close", "issue close");
    const r = sb.run(g.argv);
    expect(r.code).to.equal(0);
    expect(r.stdout).to.equal("");
    expect(r.stderr).to.equal(g.stderr);
    const i = sb.w.repo("acme", "gov_repo")!.issues[1]!;
    expect(i.state).to.equal("CLOSED");
    expect(i.comments).to.have.length(1);
  });
  it("closing twice says so and still exits 0", () => {
    const g = golden((a) => a[0] === "issue" && a[1] === "close", "issue close");
    sb.run(g.argv);
    const r = sb.run(g.argv);
    expect(r.code).to.equal(0);
    expect(r.stderr).to.match(/already closed/);
  });
  it("issue and PR numbers share one sequence", () => {
    const g = golden((a) => a[0] === "pr" && a[1] === "create", "pr create");
    const r = sb.run(g.argv);
    expect(r.stdout).to.equal("https://github.com/acme/gov_repo/pull/3\n");
    const i = sb.run(["issue", "create", "--repo", "acme/gov_repo", "--title", "next"]);
    expect(i.stdout).to.equal("https://github.com/acme/gov_repo/issues/4\n");
  });
});

describe("fake gh: pull requests", () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(seedTour); });
  afterEach(() => sb.clean());

  it("pr view on a branch with no pull request: the recorded failure, exactly", () => {
    const g = goldens().find((x) => x.argv[0] === "pr" && x.argv[1] === "view" && x.exit !== 0 && x.argv.includes("--repo"))!;
    const r = sb.run(g.argv);
    expect(r.code).to.equal(g.exit);
    expect(r.stdout).to.equal("");
    expect(r.stderr).to.equal(g.stderr);
  });
  it("pr view with no argument uses the current git branch (a linked worktree too)", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "wt-"));
    try {
      const gitdir = path.join(root, "main.git", "worktrees", "w");
      fs.mkdirSync(gitdir, { recursive: true });
      fs.writeFileSync(path.join(gitdir, "HEAD"), "ref: refs/heads/BRNCH-3-make-the-policy-ours.ISSUE-2\n");
      const work = path.join(root, "work");
      fs.mkdirSync(path.join(work, "sub"), { recursive: true });
      fs.writeFileSync(path.join(work, ".git"), `gitdir: ${gitdir}\n`);
      const g = goldens().find((x) => x.argv[0] === "pr" && x.argv[1] === "view" && x.exit !== 0 && x.argv[2] === "--json")!;
      const r = sb.run(g.argv, path.join(work, "sub"));
      expect(r.code).to.equal(1);
      expect(r.stderr).to.equal('no pull requests found for branch "BRNCH-3-make-the-policy-ours.ISSUE-2"\n');
      sb.run(["pr", "create", "--repo", "acme/gov_repo", "--base", "main", "--head", "BRNCH-3-make-the-policy-ours.ISSUE-2", "--title", "t"]);
      expect(sb.run(g.argv, path.join(work, "sub")).stdout).to.equal("3\n");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it("pr create prints the URL (the recorded line shape) and records the pull request", () => {
    const g = golden((a) => a[0] === "pr" && a[1] === "create", "pr create");
    const r = sb.run(g.argv);
    expect(r.code).to.equal(0);
    expect(r.stdout).to.match(/^https:\/\/github\.com\/acme\/gov_repo\/pull\/\d+\n$/);
    const p = sb.w.repo("acme", "gov_repo")!.prs[0]!;
    expect(p).to.include({ head: "BRNCH-3-make-the-policy-ours", base: "main", state: "OPEN" });
    expect(sb.run(g.argv).code, "a second PR for the same branch is refused").to.equal(1);
  });
  it("pr view --json state/number/body once the PR exists", () => {
    const g = golden((a) => a[0] === "pr" && a[1] === "create", "pr create");
    sb.run(g.argv);
    const base = ["pr", "view", "BRNCH-3-make-the-policy-ours", "--repo", "acme/gov_repo"];
    expect(sb.run([...base, "--json", "state", "-q", ".state"]).stdout).to.equal("OPEN\n");
    expect(sb.run([...base, "--json", "number", "--jq", ".number"]).stdout).to.equal("3\n");
    expect(parse(sb.run([...base, "--json", "number,state,headRefName"]).stdout)).to.deep.equal({ headRefName: "BRNCH-3-make-the-policy-ours", number: 3, state: "OPEN" });
  });
  it("UNVERIFIED (code-derived, to be re-recorded in T02.8): reviews, comments, commit lookup", () => {
    sb.run(golden((a) => a[0] === "pr" && a[1] === "create", "pr create").argv);
    sb.w.updateRepo("acme", "gov_repo", (r) => {
      r.prs[0]!.headSha = "a".repeat(40);
      r.prs[0]!.reviews.push({ id: 1, user: "acme-checker", state: "APPROVED", commit: "a".repeat(40), submittedAt: "2026-01-01T00:00:09Z", body: "" });
      return null;
    });
    const reviews = parse(sb.run(["api", "--paginate", "repos/acme/gov_repo/pulls/3/reviews?per_page=100"]).stdout) as { user: { login: string }; state: string; commit_id: string }[];
    expect(reviews[0]).to.include({ state: "APPROVED", commit_id: "a".repeat(40) });
    expect(reviews[0]!.user.login).to.equal("acme-checker");
    expect((parse(sb.run(["api", "repos/acme/gov_repo/pulls/3"]).stdout) as { head: { sha: string } }).head.sha).to.equal("a".repeat(40));
    expect(parse(sb.run(["api", `repos/acme/gov_repo/commits/${"a".repeat(40)}/pulls`]).stdout) as unknown[]).to.have.length(1);
    const c = sb.run(["api", "repos/acme/gov_repo/issues/3/comments", "-f", "body=hello"]);
    expect(parse(c.stdout)).to.include({ body: "hello" });
    expect(parse(sb.run(["api", "repos/acme/gov_repo/issues/3/comments"]).stdout) as unknown[]).to.have.length(1);
  });
});

describe("fake gh: projects and the nine GraphQL templates", () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(seedTour); });
  afterEach(() => sb.clean());

  it("project create --format json matches the recorded structure", () => {
    const g = golden((a) => a[0] === "project" && a[1] === "create", "project create");
    const r = sb.run(g.argv);
    expect(r.code).to.equal(0);
    expect(sameShape(parse(g.stdout), parse(r.stdout))).to.deep.equal([]);
    expect((parse(r.stdout) as { number: number }).number).to.equal(4);
  });
  it("project item-add matches the recorded structure and is idempotent", () => {
    const g = golden((a) => a[0] === "project" && a[1] === "item-add", "project item-add");
    const first = sb.run(["project", "item-add", "3", "--owner", "acme", "--url", "https://github.com/acme/gov_repo/issues/1", "--format", "json"]);
    expect(sameShape(parse(g.stdout), parse(first.stdout))).to.deep.equal([]);
    const again = sb.run(["project", "item-add", "3", "--owner", "acme", "--url", "https://github.com/acme/gov_repo/issues/1", "--format", "json"]);
    expect((parse(again.stdout) as { id: string }).id).to.equal((parse(first.stdout) as { id: string }).id);
    expect(sb.w.project("acme", 3)!.items).to.have.length(2);
  });
  it("project close", () => {
    const g = golden((a) => a[0] === "project" && a[1] === "close", "project close");
    expect(sb.run(g.argv).code).to.equal(0);
    expect(sb.w.project("acme", 3)!.closed).to.equal(true);
  });

  // One test per template, using the query gov really sent.
  const cases: [string, string, (a: string[]) => boolean][] = [
    ["G1 org probe", "org probe", (a) => isGraphql(a, "org-config.yaml")],
    ["G2 project meta", "G2", (a) => isGraphql(a, "fragment p on ProjectV2")],
    ["G3 project items", "G3", (a) => isGraphql(a, "fragment items on ProjectV2")],
    ["G4 linked repos", "G4", (a) => isGraphql(a, "shortDescription") && isGraphql(a, "repository { url }")],
    ["G5 id and title", "G5", (a) => isGraphql(a, "projectV2(number:3){id title}")],
    ["G7 viewerCanUpdate", "G7", (a) => isGraphql(a, "viewerCanUpdate")],
    ["G8 resource(url)", "G8", (a) => isGraphql(a, "resource(url: $url)")],
  ];
  for (const [name, , pred] of cases) {
    it(`${name} matches the recorded structure`, () => {
      const gs = goldens().filter((x) => pred(x.argv));
      expect(gs.length, `no golden for ${name}`).to.be.greaterThan(0);
      const g = gs[gs.length - 1]!;
      const r = sb.run(g.argv);
      expect(r.stderr).to.equal("");
      expect(r.code).to.equal(0);
      const want = parse(g.stdout.trim() || "null");
      const got = parse(r.stdout.trim());
      expect(sameShape(want, got), `${name}: ${JSON.stringify(got).slice(0, 300)}`).to.deep.equal([]);
    });
  }
  it("G3 returns the items with Status and content, and pages by cursor", () => {
    const g = goldens().find((x) => isGraphql(x.argv, "fragment items on ProjectV2"))!;
    const j = parse(sb.run(g.argv).stdout) as { data: { repositoryOwner: { projectV2: { items: { nodes: { status: { name: string } | null; content: { __typename: string; url: string; labels: { nodes: { name: string }[] } } }[]; pageInfo: { hasNextPage: boolean } } } } } };
    const nodes = j.data.repositoryOwner.projectV2.items.nodes;
    expect(nodes).to.have.length(2);
    expect(nodes[0]!.status).to.deep.equal({ name: "Todo" });
    expect(nodes[0]!.content.labels.nodes).to.deep.equal([{ name: "anchor" }]);
    expect(j.data.repositoryOwner.projectV2.items.pageInfo.hasNextPage).to.equal(false);
    sb.w.updateProject("acme", 3, (p) => { for (let n = 3; n <= 130; n++) p.items.push({ id: `x${n}`, repo: "acme/gov_repo", number: 1, kind: "Issue", status: null }); return null; });
    const page1 = parse(sb.run(g.argv).stdout) as { data: { repositoryOwner: { projectV2: { items: { pageInfo: { hasNextPage: boolean; endCursor: string } } } } } };
    expect(page1.data.repositoryOwner.projectV2.items.pageInfo.hasNextPage).to.equal(true);
  });
  it("G6 rename, then G5 sees the new title", () => {
    const g = goldens().find((x) => isGraphql(x.argv, "updateProjectV2("))!;
    const id = sb.w.project("acme", 3)!.id;
    const q = `mutation{updateProjectV2(input:{projectId:"${id}",title:"PRJ-3 · Make the policy ours"}){projectV2{id}}}`;
    const r = sb.run(["api", "graphql", "-f", `query=${q}`]);
    expect(sameShape(parse(g.stdout), parse(r.stdout))).to.deep.equal([]);
    expect(sb.w.project("acme", 3)!.title).to.equal("PRJ-3 · Make the policy ours");
  });
  it("G8 then G9: read the Status field and options, set Status to Done, G3 shows it", () => {
    const g8 = goldens().find((x) => isGraphql(x.argv, "resource(url: $url)"))!;
    const reply = parse(sb.run(g8.argv).stdout) as { data: { resource: { projectItems: { nodes: { id: string; project: { id: string; field: { id: string; options: { id: string; name: string }[] } } }[] } } } };
    const node = reply.data.resource.projectItems.nodes[0]!;
    const done = node.project.field.options.find((o) => o.name === "Done")!;
    const g9 = goldens().find((x) => isGraphql(x.argv, "updateProjectV2ItemFieldValue"))!;
    const r = sb.run(["api", "graphql", "-f", `query=${g9.argv.find((a) => a.startsWith("query="))!.slice(6)}`,
      "-f", `project=${node.project.id}`, "-f", `item=${node.id}`, "-f", `field=${node.project.field.id}`, "-f", `option=${done.id}`]);
    expect(r.code, r.stderr).to.equal(0);
    expect(sameShape(parse(g9.stdout), parse(r.stdout))).to.deep.equal([]);
    expect(sb.w.project("acme", 3)!.items.find((i) => i.id === node.id)!.status).to.equal("Done");
  });
  it("G7 --jq returns the bare value gov tests", () => {
    const g = goldens().find((x) => isGraphql(x.argv, "viewerCanUpdate"))!;
    expect(sb.run(g.argv).stdout).to.equal(g.stdout);
  });
  it("G1 --jq prints the recorded object with sorted keys", () => {
    const g = goldens().find((x) => isGraphql(x.argv, "org-config.yaml") && x.stdout.includes("gov_repo"))!;
    expect(sb.run(g.argv).stdout).to.equal(g.stdout);
  });
  it("an unknown graphql query fails loudly with a hash, and prints no answer", () => {
    const r = sb.run(["api", "graphql", "-f", "query=query { viewer { login } }"]);
    expect(r.code).to.equal(1);
    expect(r.stdout).to.equal("");
    expect(r.stderr).to.match(/gh \(sandbox\): this graphql query \(sha256:[0-9a-f]{12}\)/);
  });
  it("there are nine templates, and each one has a test above", () => {
    expect(TEMPLATE_NAMES).to.have.length(9);
  });
});

describe("fake gh: it fails loudly on what it does not know", () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(seedTour); });
  afterEach(() => sb.clean());
  it("unknown command, subcommand, api path and --json field", () => {
    for (const argv of [["repo", "delete", "x"], ["pr", "merge", "1"], ["api", "repos/acme/gov_repo/secrets"], ["issue", "view", "https://github.com/acme/gov_repo/issues/1", "--json", "nonsense"], ["release", "list"]]) {
      const r = sb.run(argv);
      expect(r.code, argv.join(" ")).to.equal(1);
      expect(r.stderr, argv.join(" ")).to.match(/gh \(sandbox\): .* not supported/);
      expect(r.stdout).to.equal("");
    }
  });
});

describe("fake gh: it never reaches the network, and every recorded shape has a home", () => {
  it("imports no networking or process module", () => {
    const bad = /from "node:(net|http|https|http2|dns|tls|dgram|child_process)"/;
    for (const f of fs.readdirSync(SRC).filter((x) => x.endsWith(".ts"))) {
      expect(fs.readFileSync(path.join(SRC, f), "utf8"), f).not.to.match(bad);
    }
  });
  it("every non-setup shape in the fixtures is answered by the fake (not 'not supported')", () => {
    const sb = makeSandbox(seedTour);
    try {
      const skip = (g: { argv: string[] }): boolean => (g.argv[0] === "repo") || (g.argv[0] === "pr" && g.argv[1] === "view" && g.argv[2] === "--json") || (g.argv[0] === "project" && g.argv[1] === "create") || g.argv[0] === "--version";
      for (const g of goldens().filter((x) => !skip(x))) {
        const r = sb.run(g.argv);
        expect(r.stderr, g.shape).not.to.match(/gh \(sandbox\): .* not supported/);
      }
    } finally { sb.clean(); }
  });
});

describe("fake gh: project list (found by the T03 tour, UNVERIFIED shape)", () => {
  it("lists the open boards of the owner as gov reads them, and leaves closed ones out", () => {
    const sb = makeSandbox(seedTour);
    try {
      sb.run(["project", "create", "--owner", "acme", "--title", "Second", "--format", "json"]);
      sb.run(["project", "close", "3", "--owner", "acme"]);
      const j = parse(sb.run(["project", "list", "--owner", "acme", "--format", "json", "--limit", "1000"]).stdout) as { projects: { number: number; title: string; url: string; closed: boolean }[]; totalCount: number };
      expect(j.totalCount).to.equal(1);
      expect(j.projects[0]).to.include({ number: 4, title: "Second", closed: false });
      expect(j.projects[0]!.url).to.match(/^https:\/\/github\.com\/orgs\/acme\/projects\/4$/);
    } finally { sb.clean(); }
  });
});

describe("fake gh read by gov's REAL GitHub adapter (the approval phase, T03)", () => {
  it("approvalOf: no review, then approved but not merged, then merged (the three answers gov gives)", async () => {
    const { createGithubVcs } = await import("../../../src/adapters/github/vcs.js");
    const { approvalOf } = await import("../../../src/intent/approval.js");
    const sb = makeSandbox(seedTour);
    try {
      sb.run(golden((a) => a[0] === "pr" && a[1] === "create", "pr create").argv);
      const vcs = createGithubVcs({ gh: (args) => { const r = sb.run([...args]); return { status: r.code, stdout: r.stdout, stderr: r.stderr }; } });
      const ref = { repo: { owner: "acme", name: "gov_repo" }, number: 3 };
      const a1 = await approvalOf(vcs, ref);
      expect(a1.ok && a1.value.approved).to.equal(false);
      expect(a1.ok && (a1.value as { reason: string }).reason).to.match(/no approving review from a person/);
      sb.w.updateRepo("acme", "gov_repo", (r) => { r.prs[0]!.reviews.push({ id: 1, user: "acme-checker", state: "APPROVED", commit: "a".repeat(40), submittedAt: "2026-01-01T00:00:09Z", body: "" }); return null; });
      const a2 = await approvalOf(vcs, ref);
      expect(a2.ok && (a2.value as { reason: string }).reason).to.match(/approved but not merged/);
      sb.w.updateRepo("acme", "gov_repo", (r) => { r.prs[0]!.state = "MERGED"; r.prs[0]!.mergedAt = "2026-01-01T00:00:10Z"; return null; });
      const a3 = await approvalOf(vcs, ref);
      expect(a3.ok && a3.value).to.deep.include({ approved: true, by: "acme-checker" });
      const list = await vcs.changeRequests({ owner: "acme", name: "gov_repo" }, { state: "merged" });
      expect(list.ok && list.value.map((c) => c.ref.number)).to.deep.equal([3]);
    } finally { sb.clean(); }
  });
});

describe("fake gh: search issues (what gov asks for the signals of other projects)", () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(seedTour); });
  afterEach(() => sb.clean());

  it("finds issues of the repository by label, state and words in the text", () => {
    const all = JSON.parse(sb.run(["search", "issues", "--repo", "acme/gov_repo", "--json", "url,title,state", "--limit", "500", "--state", "open"]).stdout) as Array<{ title: string }>;
    expect(all.map((i) => i.title)).to.have.members(["Make the policy ours: project scope & anchor", "Put our name on the policy"]);
    const anchors = JSON.parse(sb.run(["search", "issues", "--repo", "acme/gov_repo", "--json", "title", "--label", "anchor"]).stdout) as unknown[];
    expect(anchors).to.have.length(1);
    const words = JSON.parse(sb.run(["search", "issues", "--repo", "acme/gov_repo", "--json", "title", "--", "edit title in:body"]).stdout) as unknown[];
    expect(words).to.have.length(1);
    expect(JSON.parse(sb.run(["search", "issues", "--repo", "acme/gov_repo", "--json", "title", "--", "nothing like this in:body"]).stdout)).to.deep.equal([]);
  });
  it("refuses anything but `search issues`", () => {
    expect(sb.run(["search", "repos", "--json", "name"]).code).not.to.equal(0);
  });
});
