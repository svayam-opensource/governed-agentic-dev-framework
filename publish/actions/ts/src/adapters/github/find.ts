// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Finding issues on GitHub for `gov work --issues / --parent / --pick` (gadf#479 slice 3): what the port's
 * `findItems`, `childrenOf` and `assignedToMe` mean here. The query text and reply shapes live in this file and are
 * pure, so they are tested without the network; the adapter only sends them.
 *
 * A person's query is GitHub search syntax, passed through — gov adds only what keeps it safe and on-topic:
 * issues (never pull requests), open ones unless the query says otherwise, and the org's own scope unless the query
 * names one (gov will not search all of GitHub).
 */
import type { FoundItem, FoundItems } from "../../ports/work-tracker.js";

/** GitHub's search answers at most 100 per page; gov never needs more than one page (a group is capped far lower). */
export const GITHUB_PAGE_MAX = 100;

const ISSUE_FIELDS = `url number title state repository { name owner { login } }`;

export const SEARCH_ISSUES = `query($q: String!, $n: Int!) {
  search(query: $q, type: ISSUE, first: $n) {
    issueCount
    nodes { __typename ... on Issue { ${ISSUE_FIELDS} } }
  }
}`;

export const SUB_ISSUES = `query($url: URI!, $n: Int!) {
  resource(url: $url) {
    __typename
    ... on Issue { subIssues(first: $n) { totalCount nodes { ${ISSUE_FIELDS} } } }
  }
}`;

const has = (q: string, re: RegExp): boolean => re.test(q);

/**
 * The query as sent: the person's own text, plus `is:issue` (unless it says `is:issue`/`type:issue`), `is:open`
 * (unless it names a state), and `org:<defaultOwner>` (unless it names a `repo:`, `org:`, `user:` or `owner:`).
 */
export function scopeGithubQuery(query: string, defaultOwner: string): string {
  const q = query.trim().replace(/\s+/g, " ");
  const add: string[] = [];
  if (!has(q, /(?:^|\s)(?:is|type):issue\b/i)) add.push("is:issue");
  if (!has(q, /(?:^|\s)(?:is:(?:open|closed)|state:\w+)\b/i)) add.push("is:open");
  if (!has(q, /(?:^|\s)-?(?:repo|org|user|owner):\S/i) && defaultOwner) add.push(`org:${defaultOwner}`);
  return [q, ...add].filter(Boolean).join(" ");
}

interface IssueNode {
  readonly __typename?: string;
  readonly url?: string;
  readonly number?: number;
  readonly title?: string;
  readonly state?: string;
  readonly repository?: { readonly name?: string; readonly owner?: { readonly login?: string } | null } | null;
}

/** One reply node as a {@link FoundItem}, or null for anything that is not a readable issue (a PR, a hidden node). */
export function foundFromNode(n: IssueNode | null | undefined): FoundItem | null {
  if (!n || (n.__typename && n.__typename !== "Issue")) return null;
  const owner = n.repository?.owner?.login, repo = n.repository?.name;
  if (!owner || !repo || typeof n.number !== "number" || !n.url) return null;
  return {
    ref: { url: `https://github.com/${owner}/${repo}/issues/${n.number}` },
    short: `${repo}#${n.number}`,
    title: n.title ?? "",
    state: (n.state ?? "").toLowerCase() === "closed" ? "closed" : "open",
  };
}

/** A search or sub-issue reply as {@link FoundItems}: the readable issues, and the count GitHub reported. */
export function foundFromReply(nodes: readonly (IssueNode | null)[] | undefined, total: number | undefined): FoundItems {
  const items = (nodes ?? []).map(foundFromNode).filter((x): x is FoundItem => x !== null);
  return { items, total: Math.max(typeof total === "number" ? total : 0, items.length) };
}
