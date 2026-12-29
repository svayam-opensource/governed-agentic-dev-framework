// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The commands that are not GraphQL: identity, repository, labels, issues, pull requests, and `gh api` paths
 * (gov sandbox, plan T02.4 and T02.6). Reply shapes are the ones seen in the first recorded tour (T01); the
 * pull-request review and comment paths are code-derived and marked UNVERIFIED until the approval phase is
 * recorded (plan T02.8).
 */
import { first, typedValue } from "./args.js";
import { GhExit, labelNotFound, noPullRequest, notFound, repositoryEmpty, unsupported } from "./errors.js";
import { currentBranch } from "./git-head.js";
import type { Ctx, Out } from "./types.js";
import { ZERO_SHA, type IssueState, type PullState, type RepoState } from "./world.js";

const HOST = "https://github.com";

// ------------------------------------------------------------------------------------------------ references
export interface Ref { owner: string; name: string; number: number }

/** `https://github.com/o/r/issues/7`, `.../pull/7`, or `7` / `#7` with `--repo o/r`. */
export function parseRef(arg: string | undefined, repoFlag: string | null): Ref | null {
  if (!arg) return null;
  const u = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)/.exec(arg);
  if (u) return { owner: u[1]!, name: u[2]!, number: Number(u[3]) };
  const n = /^#?(\d+)$/.exec(arg);
  if (n && repoFlag) {
    const [owner, name] = repoFlag.split("/");
    if (owner && name) return { owner, name, number: Number(n[1]) };
  }
  return null;
}

function splitRepo(slug: string | null): { owner: string; name: string } {
  const [owner, name] = (slug ?? "").split("/");
  if (!owner || !name) throw unsupported("a call with no --repo owner/name (the sandbox cannot guess the repository)");
  return { owner, name };
}

const urlOf = (r: RepoState, kind: "issues" | "pull", n: number): string => `${HOST}/${r.owner}/${r.name}/${kind}/${n}`;

// ------------------------------------------------------------------------------------------------ JSON shapes
function labelObjects(r: RepoState, names: readonly string[]): unknown[] {
  return names.map((n, i) => {
    const l = r.labels.find((x) => x.name === n);
    return { id: `LA_sandbox_${i + 1}`, name: n, description: l?.description ?? "", color: l?.color ?? "ededed" };
  });
}
function userObjects(logins: readonly string[]): unknown[] {
  return logins.map((login, i) => ({ id: `U_sandbox_${i + 1}`, login, name: "", databaseId: 1001 + i }));
}

/** The issue as `gh issue view|list --json` shows it, with only the fields asked for. */
function issueJson(r: RepoState, i: IssueState, fields: readonly string[]): Record<string, unknown> {
  const all: Record<string, unknown> = {
    number: i.number, title: i.title, body: i.body, state: i.state, url: urlOf(r, "issues", i.number),
    labels: labelObjects(r, i.labels), assignees: userObjects(i.assignees),
    author: { login: i.author }, createdAt: i.createdAt, closedAt: i.closedAt,
    comments: i.comments.map((c) => ({ id: `IC_sandbox_${c.id}`, author: { login: c.user }, body: c.body, createdAt: c.createdAt })),
  };
  return project(all, fields, "issue");
}
function pullJson(r: RepoState, p: PullState, fields: readonly string[]): Record<string, unknown> {
  const all: Record<string, unknown> = {
    number: p.number, title: p.title, body: p.body, state: p.state, url: urlOf(r, "pull", p.number),
    headRefName: p.head, baseRefName: p.base, isDraft: p.draft, mergedAt: p.mergedAt,
    labels: labelObjects(r, p.labels), assignees: userObjects(p.assignees),
    author: { login: p.author }, createdAt: p.createdAt, headRefOid: p.headSha,
  };
  return project(all, fields, "pr");
}
function project(all: Record<string, unknown>, fields: readonly string[], what: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of [...fields].sort()) {
    if (!(f in all)) throw unsupported(`--json ${f} on ${what}`);
    out[f] = all[f];
  }
  return out;
}

function mustRepo(c: Ctx, owner: string, name: string): RepoState {
  const r = c.w.repo(owner, name);
  if (!r) throw notFound();
  return r;
}

// ------------------------------------------------------------------------------------------------ identity
export const VERSION_TEXT = "gh version 2.91.0 (sandbox)\nhttps://github.com/cli/cli/releases/tag/v2.91.0\n";

function userBody(c: Ctx): Record<string, unknown> {
  const u = c.w.me();
  return { login: u.login, id: u.id, node_id: `U_sandbox_${u.id}`, type: "User", name: u.name, email: u.email, site_admin: false };
}

export function api(c: Ctx): Out {
  const ep = (c.a.positional[1] ?? "").replace(/^\/+/, "");
  const method = (c.a.method ?? (c.a.fields.length ? "POST" : "GET")).toUpperCase();
  if (ep === "user" && method === "GET") {
    if (c.a.bools.has("include")) {
      const head = "HTTP/2.0 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nX-Oauth-Scopes: repo, read:org, project, workflow\r\n\r\n";
      return { text: head + JSON.stringify(userBody(c)) };
    }
    return { json: userBody(c), newline: false };
  }
  if (ep === "user/orgs") {
    const logins = new Set<string>();
    for (const r of c.w.listRepos()) logins.add(r.owner);
    return { json: [...logins].map((login) => ({ login })), newline: false };
  }
  let m: RegExpExecArray | null;
  if ((m = /^orgs\/([^/]+)$/.exec(ep))) {
    return { json: { login: m[1], plan: { name: "free" }, type: "Organization" }, newline: false };
  }
  if ((m = /^repos\/([^/]+)\/([^/]+)$/.exec(ep))) {
    const r = mustRepo(c, m[1]!, m[2]!);
    return { json: {
      name: r.name, full_name: `${r.owner}/${r.name}`, private: r.private, visibility: r.private ? "private" : "public",
      owner: { login: r.owner }, default_branch: r.defaultBranch, html_url: `${HOST}/${r.owner}/${r.name}`,
      permissions: { admin: true, maintain: true, push: true, triage: true, pull: true },
    }, newline: false };
  }
  if ((m = /^repos\/([^/]+)\/([^/]+)\/contents$/.exec(ep))) {
    const r = mustRepo(c, m[1]!, m[2]!);
    if (r.empty) throw repositoryEmpty();
    return { json: r.rootEntries.map((name) => ({ name, path: name, type: "file" })), newline: false };
  }
  if ((m = /^repos\/([^/]+)\/([^/]+)\/(.+)$/.exec(ep))) return pullApi(c, m[1]!, m[2]!, m[3]!, method);
  throw unsupported(`gh api ${ep}`);
}

// ------------------------------------------------------------------------------------------------ pull-request API (UNVERIFIED: code-derived)
function pullApi(c: Ctx, owner: string, name: string, rest: string, method: string): Out {
  const r = mustRepo(c, owner, name);
  const q = rest.split("?");
  const path = q[0]!;
  const query = new URLSearchParams(q[1] ?? "");
  let m: RegExpExecArray | null;
  const pullBody = (p: PullState): Record<string, unknown> => ({
    number: p.number, state: p.state === "OPEN" ? "open" : "closed", merged: p.state === "MERGED", title: p.title, body: p.body,
    head: { ref: p.head, sha: p.headSha || ZERO_SHA }, base: { ref: p.base }, user: { login: p.author },
    html_url: urlOf(r, "pull", p.number), draft: p.draft, merged_at: p.mergedAt,
  });
  if (path === "pulls" && method === "GET") {
    const state = query.get("state") ?? "open";
    const head = query.get("head")?.split(":").pop();
    const list = r.prs.filter((p) => (state === "all" || (state === "open" ? p.state === "OPEN" : p.state !== "OPEN")) && (!head || p.head === head));
    return { json: list.map(pullBody), newline: false };
  }
  if ((m = /^pulls\/(\d+)$/.exec(path)) && method === "GET") {
    const p = r.prs.find((x) => x.number === Number(m![1]));
    if (!p) throw notFound();
    return { json: pullBody(p), newline: false };
  }
  if ((m = /^pulls\/(\d+)\/reviews$/.exec(path)) && method === "GET") {
    const p = r.prs.find((x) => x.number === Number(m![1]));
    if (!p) throw notFound();
    return { json: p.reviews.map((v) => ({ id: v.id, user: { login: v.user }, state: v.state, commit_id: v.commit, submitted_at: v.submittedAt, body: v.body })), newline: false };
  }
  if ((m = /^pulls\/(\d+)\/(comments|requested_reviewers)$/.exec(path)) && method === "GET") {
    return { json: m[2] === "comments" ? [] : { users: [], teams: [] }, newline: false };
  }
  if ((m = /^issues\/(\d+)\/comments$/.exec(path))) {
    const n = Number(m[1]);
    const holder = r.issues.find((x) => x.number === n) ?? r.prs.find((x) => x.number === n);
    if (!holder) throw notFound();
    if (method === "GET") return { json: holder.comments.map((cm) => ({ id: cm.id, user: { login: cm.user }, body: cm.body, created_at: cm.createdAt })), newline: false };
    const body = c.a.fields.find((f) => f.name === "body");
    if (!body) throw unsupported("a comment with no body field");
    const made = c.w.updateRepo(owner, name, (rr) => {
      const h = rr.issues.find((x) => x.number === n) ?? rr.prs.find((x) => x.number === n)!;
      const cm = { id: nextCommentId(rr), user: c.w.me().login, body: String(typedValue(body)), createdAt: c.w.now() };
      h.comments.push(cm);
      return cm;
    })!;
    return { json: { id: made.id, body: made.body, user: { login: made.user } }, newline: false };
  }
  if ((m = /^commits\/([0-9a-f]{7,40})\/pulls$/i.exec(path))) {
    const sha = m[1]!.toLowerCase();
    return { json: r.prs.filter((p) => p.headSha && p.headSha.toLowerCase().startsWith(sha)).map(pullBody), newline: false };
  }
  throw unsupported(`gh api repos/${owner}/${name}/${rest}`);
}

function nextCommentId(r: RepoState): number {
  let max = 0;
  for (const h of [...r.issues, ...r.prs]) for (const cm of h.comments) max = Math.max(max, cm.id);
  return max + 1;
}

// ------------------------------------------------------------------------------------------------ labels
export function labelCreate(c: Ctx): Out {
  const { owner, name } = splitRepo(c.a.repo);
  const label = c.a.positional[2];
  if (!label) throw unsupported("label create with no name");
  const color = first(c.a, "color") ?? "ededed";
  const description = first(c.a, "description") ?? "";
  const res = c.w.updateRepo(owner, name, (r) => {
    if (r.labels.some((l) => l.name.toLowerCase() === label.toLowerCase())) {
      return new GhExit(1, `label with name "${label}" already exists; use \`--force\` to update its color and description\n`);
    }
    r.labels.push({ name: label, color: color.replace(/^#/, "").toUpperCase(), description });
    return null;
  });
  if (res === null && !c.w.repo(owner, name)) throw notFound();
  if (res instanceof GhExit) throw res;
  return { text: "" };
}

// ------------------------------------------------------------------------------------------------ issues
function needRef(c: Ctx, idx: number): Ref {
  const ref = parseRef(c.a.positional[idx], c.a.repo);
  if (!ref) throw unsupported(`an issue/PR argument '${c.a.positional[idx] ?? ""}' (give a URL, or a number with --repo)`);
  return ref;
}

export function issue(c: Ctx): Out {
  const sub = c.a.positional[1];
  switch (sub) {
    case "create": return issueCreate(c);
    case "edit": return issueEdit(c);
    case "close": return issueState(c, "CLOSED");
    case "reopen": return issueState(c, "OPEN");
    case "comment": return issueComment(c);
    case "view": return issueView(c);
    case "list": return issueList(c);
    default: throw unsupported(`issue ${sub ?? ""}`.trim());
  }
}

function resolveLogin(c: Ctx, who: string): string { return who === "@me" ? c.w.me().login : who; }

function issueCreate(c: Ctx): Out {
  const { owner, name } = splitRepo(c.a.repo);
  const title = first(c.a, "title");
  if (!title) throw unsupported("issue create with no --title");
  const labels = c.a.values.label ?? [];
  const assignees = (c.a.values.assignee ?? []).map((x) => resolveLogin(c, x));
  const out = c.w.updateRepo(owner, name, (r) => {
    for (const l of labels) if (!r.labels.some((x) => x.name === l)) return labelNotFound(l);
    const number = r.next++;
    const i: IssueState = {
      number, title, body: first(c.a, "body") ?? "", state: "OPEN", labels: [...labels], assignees, comments: [],
      author: c.w.me().login, createdAt: c.w.now(), closedAt: null, nodeId: `I_sandbox_${owner}_${name}_${number}`,
    };
    r.issues.push(i);
    return i;
  });
  if (out === null) throw notFound();
  if (out instanceof GhExit) throw out;
  return { text: `${HOST}/${owner}/${name}/issues/${out.number}\n` };
}

function findIssue(r: RepoState, n: number): IssueState {
  const i = r.issues.find((x) => x.number === n);
  if (!i) throw new GhExit(1, `GraphQL: Could not resolve to an issue or pull request with the number of ${n}. (repository.issue)\n`);
  return i;
}

function issueEdit(c: Ctx): Out {
  const ref = needRef(c, 2);
  const res = c.w.updateRepo(ref.owner, ref.name, (r) => {
    const i = findIssue(r, ref.number);
    for (const a of c.a.values.addassignee ?? []) { const l = resolveLogin(c, a); if (!i.assignees.includes(l)) i.assignees.push(l); }
    for (const a of c.a.values.removeassignee ?? []) i.assignees = i.assignees.filter((x) => x !== resolveLogin(c, a));
    for (const l of c.a.values.addlabel ?? []) { if (!r.labels.some((x) => x.name === l)) return labelNotFound(l); if (!i.labels.includes(l)) i.labels.push(l); }
    for (const l of c.a.values.removelabel ?? []) i.labels = i.labels.filter((x) => x !== l);
    const t = first(c.a, "title"); if (t !== null) i.title = t;
    const b = first(c.a, "body"); if (b !== null) i.body = b;
    return null;
  });
  if (res === null && !c.w.repo(ref.owner, ref.name)) throw notFound();
  if (res instanceof GhExit) throw res;
  return { text: `${HOST}/${ref.owner}/${ref.name}/issues/${ref.number}\n` };
}

function issueState(c: Ctx, to: "OPEN" | "CLOSED"): Out {
  const ref = needRef(c, 2);
  const comment = first(c.a, "comment");
  let title = "";
  let already = false;
  const res = c.w.updateRepo(ref.owner, ref.name, (r) => {
    const i = findIssue(r, ref.number);
    title = i.title;
    if (i.state === to) { already = true; return null; }
    i.state = to;
    i.closedAt = to === "CLOSED" ? c.w.now() : null;
    if (comment) i.comments.push({ id: nextCommentId(r), user: c.w.me().login, body: comment, createdAt: c.w.now() });
    return null;
  });
  if (res === null && !c.w.repo(ref.owner, ref.name)) throw notFound();
  const verb = to === "CLOSED" ? "Closed" : "Reopened";
  const slug = `${ref.owner}/${ref.name}#${ref.number}`;
  return { text: "", stderr: already ? `! Issue ${slug} (${title}) is already ${to === "CLOSED" ? "closed" : "open"}\n` : `✓ ${verb} issue ${slug} (${title})\n` };
}

function issueComment(c: Ctx): Out {
  const ref = needRef(c, 2);
  const body = first(c.a, "body");
  if (body === null) throw unsupported("issue comment with no --body");
  let id = 0;
  c.w.updateRepo(ref.owner, ref.name, (r) => {
    const i = findIssue(r, ref.number);
    id = nextCommentId(r);
    i.comments.push({ id, user: c.w.me().login, body, createdAt: c.w.now() });
    return null;
  });
  return { text: `${HOST}/${ref.owner}/${ref.name}/issues/${ref.number}#issuecomment-${id}\n` };
}

function issueView(c: Ctx): Out {
  const ref = needRef(c, 2);
  const r = mustRepo(c, ref.owner, ref.name);
  const i = findIssue(r, ref.number);
  if (!c.a.json) throw unsupported("issue view without --json");
  return { json: issueJson(r, i, c.a.json), newline: true };
}

function issueList(c: Ctx): Out {
  const { owner, name } = splitRepo(c.a.repo);
  const r = mustRepo(c, owner, name);
  if (!c.a.json) throw unsupported("issue list without --json");
  const state = (first(c.a, "state") ?? "open").toLowerCase();
  const labels = c.a.values.label ?? [];
  const limit = Number(first(c.a, "limit") ?? "30");
  const rows = r.issues
    .filter((i) => (state === "all" || i.state.toLowerCase() === state) && labels.every((l) => i.labels.includes(l)))
    .sort((a, b) => b.number - a.number)
    .slice(0, limit)
    .map((i) => issueJson(r, i, c.a.json!));
  return { json: rows, newline: true };
}

/** `gh search issues --repo o/n [--label l] [--state s] --json f -- "<words> in:body"`: this repository only, words matched in the body. */
export function search(c: Ctx): Out {
  if (c.a.positional[1] !== "issues") throw unsupported(`search ${c.a.positional[1] ?? ""}`.trim());
  const { owner, name } = splitRepo(c.a.repo);
  const r = mustRepo(c, owner, name);
  if (!c.a.json) throw unsupported("search issues without --json");
  const state = (first(c.a, "state") ?? "").toLowerCase();
  const labels = c.a.values.label ?? [];
  const limit = Number(first(c.a, "limit") ?? "30");
  const words = (c.a.positional[2] ?? "").replace(/\bin:body\b/g, " ").split(/\s+/).filter(Boolean).map((w) => w.toLowerCase());
  const rows = r.issues
    .filter((i) => (!state || i.state.toLowerCase() === state) && labels.every((l) => i.labels.includes(l)))
    .filter((i) => words.every((w) => `${i.title}\n${i.body}`.toLowerCase().includes(w)))
    .sort((a, b) => b.number - a.number)
    .slice(0, limit)
    .map((i) => issueJson(r, i, c.a.json!));
  return { json: rows, newline: true };
}

// ------------------------------------------------------------------------------------------------ pull requests
export function pr(c: Ctx): Out {
  const sub = c.a.positional[1];
  switch (sub) {
    case "create": return prCreate(c);
    case "view": return prView(c);
    case "edit": return prEdit(c);
    default: throw unsupported(`pr ${sub ?? ""}`.trim());
  }
}

function prCreate(c: Ctx): Out {
  const { owner, name } = splitRepo(c.a.repo);
  const head = first(c.a, "head");
  const base = first(c.a, "base");
  const title = first(c.a, "title");
  if (!head || !base || !title) throw unsupported("pr create without --head, --base and --title");
  const out = c.w.updateRepo(owner, name, (r) => {
    const open = r.prs.find((p) => p.head === head && p.state === "OPEN");
    if (open) return new GhExit(1, `a pull request for branch "${head}" into branch "${base}" already exists:\n${urlOf(r, "pull", open.number)}\n`);
    const number = r.next++;
    const p: PullState = {
      number, title, body: first(c.a, "body") ?? "", state: "OPEN", head, base, headSha: "", draft: c.a.bools.has("draft"),
      labels: [], assignees: [], reviews: [], comments: [], author: c.w.me().login, createdAt: c.w.now(), mergedAt: null,
      nodeId: `PR_sandbox_${owner}_${name}_${number}`,
    };
    r.prs.push(p);
    return p;
  });
  if (out === null) throw notFound();
  if (out instanceof GhExit) throw out;
  return { text: `${HOST}/${owner}/${name}/pull/${out.number}\n` };
}

/** The pull request a `pr view` / `pr edit` argument names: a number or URL, a branch, or (no argument) the current branch. */
function findPull(c: Ctx, idx: number): { r: RepoState; p: PullState } {
  const arg = c.a.positional[idx];
  const ref = parseRef(arg, c.a.repo);
  if (ref) {
    const r = mustRepo(c, ref.owner, ref.name);
    const p = r.prs.find((x) => x.number === ref.number);
    if (!p) throw new GhExit(1, `GraphQL: Could not resolve to a PullRequest with the number of ${ref.number}. (repository.pullRequest)\n`);
    return { r, p };
  }
  const branch = arg ?? currentBranch(c.cwd);
  if (!branch) throw unsupported("pr view with no branch (the working directory is not on a git branch)");
  const slugs = c.a.repo ? [splitRepo(c.a.repo)] : c.w.listRepos().map((x) => ({ owner: x.owner, name: x.name }));
  for (const s of slugs) {
    const r = c.w.repo(s.owner, s.name);
    const mine = r?.prs.filter((x) => x.head === branch).sort((a, b) => b.number - a.number)[0];
    if (r && mine) return { r, p: mine };
  }
  throw noPullRequest(branch);
}

function prView(c: Ctx): Out {
  const { r, p } = findPull(c, 2);
  if (!c.a.json) throw unsupported("pr view without --json");
  return { json: pullJson(r, p, c.a.json), newline: true };
}

function prEdit(c: Ctx): Out {
  const { r, p } = findPull(c, 2);
  c.w.updateRepo(r.owner, r.name, (rr) => {
    const x = rr.prs.find((y) => y.number === p.number)!;
    const t = first(c.a, "title"); if (t !== null) x.title = t;
    const b = first(c.a, "body"); if (b !== null) x.body = b;
    for (const l of c.a.values.addlabel ?? []) if (!x.labels.includes(l)) x.labels.push(l);
    return null;
  });
  return { text: `${urlOf(r, "pull", p.number)}\n` };
}
