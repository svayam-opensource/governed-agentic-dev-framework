// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gh project ...` and the nine GraphQL query templates gov sends about boards (gov sandbox, plan T02.5).
 *
 * GraphQL is matched BY TEMPLATE, not parsed: gov writes these queries itself and there are nine of them, each
 * with text no other has. A query nobody matches fails loudly with a hash of its text, so a new gov query shows
 * up as a clear failure and a new handler, never as a wrong answer.
 *
 *   G1 org probe (repos holding org-config.yaml)      G6 rename a project (updateProjectV2)
 *   G2 project meta (number title closed url ...)     G7 viewerCanUpdate
 *   G3 project items with Status and content, paged   G8 resource(url): an issue/PR's project items + Status field
 *   G4 project id/title + the repos its items live in G9 set an item's Status (updateProjectV2ItemFieldValue)
 *   G5 project id and title by number
 */
import { createHash } from "node:crypto";
import { first, typedValue } from "./args.js";
import { GhExit, notFound, unsupported } from "./errors.js";
import { parseRef } from "./rest.js";
import type { Ctx, Out } from "./types.js";
import type { ItemState, ProjectState, RepoState } from "./world.js";

const HOST = "https://github.com";

// ------------------------------------------------------------------------------------------------ gh project ...
function mustProject(c: Ctx, owner: string, n: number): ProjectState {
  const p = c.w.project(owner, n);
  if (!p) throw new GhExit(1, `GraphQL: Could not resolve to a ProjectV2 with the number ${n}. (organization.projectV2)\n`);
  return p;
}

function projectJson(p: ProjectState): Record<string, unknown> {
  return {
    closed: p.closed, fields: { totalCount: 13 }, id: p.id, items: { totalCount: p.items.length }, number: p.number,
    owner: { login: p.owner, type: "Organization" }, public: false, readme: "", shortDescription: p.description ?? "",
    title: p.title, url: p.url,
  };
}

export function projectCmd(c: Ctx): Out {
  const sub = c.a.positional[1];
  const owner = first(c.a, "owner");
  if (!owner) throw unsupported(`project ${sub ?? ""} with no --owner`);
  switch (sub) {
    case "create": {
      const title = first(c.a, "title");
      if (!title) throw unsupported("project create with no --title");
      return { json: projectJson(c.w.createProject(owner, title)), newline: true };
    }
    case "list": {
      // UNVERIFIED shape (not in the first recording; found by the T03 tour): {"projects":[...],"totalCount":n}, open boards only.
      const open = c.w.projectsOf(owner).filter((p) => !p.closed).sort((a, b) => a.number - b.number);
      return { json: { projects: open.map(projectJson), totalCount: open.length }, newline: true };
    }
    case "close": {
      const n = Number(c.a.positional[2]);
      mustProject(c, owner, n);
      c.w.updateProject(owner, n, (p) => { p.closed = true; return null; });
      return { text: "" };
    }
    case "item-add": {
      const n = Number(c.a.positional[2]);
      mustProject(c, owner, n);
      const url = first(c.a, "url") ?? "";
      const ref = parseRef(url, null);
      if (!ref) throw unsupported(`project item-add with the url '${url}'`);
      const repo = c.w.repo(ref.owner, ref.name);
      if (!repo) throw notFound();
      const kind: "Issue" | "PullRequest" = /\/pull\/\d+/.test(url) ? "PullRequest" : "Issue";
      const holder = kind === "Issue" ? repo.issues.find((i) => i.number === ref.number) : repo.prs.find((i) => i.number === ref.number);
      if (!holder) throw new GhExit(1, `GraphQL: Could not resolve to an issue or pull request with the number of ${ref.number}. (repository.issue)\n`);
      const slug = `${ref.owner}/${ref.name}`;
      let item: ItemState | undefined;
      c.w.updateProject(owner, n, (p) => {
        item = p.items.find((x) => x.repo.toLowerCase() === slug.toLowerCase() && x.number === ref.number && x.kind === kind);
        if (!item) { item = { id: c.w.nodeId("PVTI"), repo: slug, number: ref.number, kind, status: "Todo" }; p.items.push(item); }
        return null;
      });
      return { json: { body: holder.body, id: item!.id, title: holder.title, type: kind, url }, newline: true };
    }
    default: throw unsupported(`project ${sub ?? ""}`.trim());
  }
}

// ------------------------------------------------------------------------------------------------ GraphQL
type Vars = Record<string, string | number | boolean | null>;
interface Template { name: string; match: (q: string) => boolean; run: (c: Ctx, q: string, v: Vars) => unknown }

const cursor = (i: number): string => Buffer.from(`c:${i}`).toString("base64");
const fromCursor = (s: unknown): number => {
  if (typeof s !== "string" || !s) return 0;
  const m = /^c:(\d+)$/.exec(Buffer.from(s, "base64").toString("utf8"));
  return m ? Number(m[1]) + 1 : 0;
};

function contentOf(c: Ctx, it: ItemState): { repo: RepoState; holder: { number: number; title: string; body: string; state: string; labels: string[]; assignees: string[] }; url: string } | null {
  const [owner, name] = it.repo.split("/");
  const repo = c.w.repo(owner!, name!);
  if (!repo) return null;
  const holder = it.kind === "Issue" ? repo.issues.find((i) => i.number === it.number) : repo.prs.find((i) => i.number === it.number);
  if (!holder) return null;
  return { repo, holder, url: `${HOST}/${repo.owner}/${repo.name}/${it.kind === "Issue" ? "issues" : "pull"}/${it.number}` };
}

const TEMPLATES: Template[] = [
  { // G1
    name: "org probe",
    match: (q) => /repositories\(first:\s*100\)/.test(q) && q.includes("org-config.yaml"),
    run: (c, _q, v) => {
      const org = String(v.org ?? "").toLowerCase();
      const repos = c.w.listRepos().filter((r) => r.owner.toLowerCase() === org);
      return { data: { organization: { repositories: { pageInfo: { hasNextPage: false }, nodes: repos.map((r) => ({
        nameWithOwner: `${r.owner}/${r.name}`, object: r.govRepo ? { __typename: "Blob" } : null,
      })) } } } };
    },
  },
  { // G2
    name: "project meta",
    match: (q) => q.includes("repositoryOwner") && q.includes("fragment p on ProjectV2"),
    run: (c, _q, v) => {
      const p = c.w.project(String(v.owner), Number(v.number));
      return { data: { repositoryOwner: { projectV2: p ? { number: p.number, title: p.title, closed: p.closed, url: p.url, shortDescription: p.description } : null } } };
    },
  },
  { // G3
    name: "project items",
    match: (q) => q.includes("repositoryOwner") && q.includes("fragment items on ProjectV2"),
    run: (c, _q, v) => {
      const p = c.w.project(String(v.owner), Number(v.number));
      if (!p) return { data: { repositoryOwner: { projectV2: null } } };
      const start = fromCursor(v.after);
      const page = p.items.slice(start, start + 100);
      const nodes = page.flatMap((it) => {
        const k = contentOf(c, it);
        if (!k) return [];
        return [{
          id: it.id,
          status: it.status ? { name: it.status } : null,
          content: {
            __typename: it.kind, url: k.url, title: k.holder.title, body: k.holder.body, state: k.holder.state,
            labels: { nodes: k.holder.labels.map((name) => ({ name })) },
            assignees: { nodes: k.holder.assignees.map((login) => ({ login })) },
          },
        }];
      });
      const more = start + 100 < p.items.length;
      return { data: { repositoryOwner: { projectV2: { items: { pageInfo: { hasNextPage: more, endCursor: p.items.length ? cursor(Math.min(start + 100, p.items.length) - 1) : null }, nodes } } } } };
    },
  },
  { // G4
    name: "project with linked repos",
    match: (q) => /projectV2\(number:\s*\d+\)\s*\{\s*id\s+title\s+shortDescription\s+items\(first:\s*100\)/.test(q),
    run: (c, q) => {
      const m = /organization\(login:\s*"([^"]+)"\)\s*\{\s*projectV2\(number:\s*(\d+)\)/.exec(q)!;
      const p = c.w.project(m[1]!, Number(m[2]));
      if (!p) return { data: { organization: { projectV2: null } } };
      const nodes = p.items.flatMap((it) => {
        const k = contentOf(c, it);
        return k ? [{ content: { url: k.url, repository: { url: `${HOST}/${k.repo.owner}/${k.repo.name}` } } }] : [];
      });
      return { data: { organization: { projectV2: { id: p.id, title: p.title, shortDescription: p.description, items: { pageInfo: { hasNextPage: false, endCursor: p.items.length ? cursor(p.items.length - 1) : null }, nodes } } } } };
    },
  },
  { // G5
    name: "project id and title",
    match: (q) => /projectV2\(number:\s*\d+\)\s*\{\s*id\s+title\s*\}/.test(q),
    run: (c, q) => {
      const m = /organization\(login:\s*"([^"]+)"\)\s*\{\s*projectV2\(number:\s*(\d+)\)/.exec(q)!;
      const p = c.w.project(m[1]!, Number(m[2]));
      return { data: { organization: { projectV2: p ? { id: p.id, title: p.title } : null } } };
    },
  },
  { // G6
    name: "rename project",
    match: (q) => q.includes("updateProjectV2(") && q.includes("title:"),
    run: (c, q) => {
      const m = /projectId:\s*"([^"]+)"\s*,\s*title:\s*"((?:[^"\\]|\\.)*)"/.exec(q);
      if (!m) throw unsupported("updateProjectV2 with this input");
      const title = JSON.parse(`"${m[2]}"`) as string;
      const p = c.w.allProjects().find((x) => x.id === m[1]);
      if (!p) throw new GhExit(1, "gh: Could not resolve to a node with the global id of the project. (HTTP 200)\n");
      c.w.updateProject(p.owner, p.number, (x) => { x.title = title; return null; });
      return { data: { updateProjectV2: { projectV2: { id: p.id } } } };
    },
  },
  { // G7
    name: "viewerCanUpdate",
    match: (q) => q.includes("viewerCanUpdate"),
    run: (c, _q, v) => {
      const p = c.w.project(String(v.o), Number(v.n));
      return { data: { organization: { projectV2: p ? { viewerCanUpdate: true } : null } } };
    },
  },
  { // G8
    name: "issue or PR project items",
    match: (q) => q.includes("resource(url:") && q.includes("projectItems"),
    run: (c, _q, v) => {
      const ref = parseRef(String(v.url), null);
      const isPr = /\/pull\/\d+/.test(String(v.url));
      if (!ref) return { data: { resource: null } };
      const repo = c.w.repo(ref.owner, ref.name);
      const holder = repo && (isPr ? repo.prs.find((x) => x.number === ref.number) : repo.issues.find((x) => x.number === ref.number));
      if (!repo || !holder) return { data: { resource: null } };
      const slug = `${ref.owner}/${ref.name}`.toLowerCase();
      const nodes = c.w.allProjects().flatMap((p) => p.items
        .filter((it) => it.repo.toLowerCase() === slug && it.number === ref.number && it.kind === (isPr ? "PullRequest" : "Issue"))
        .map((it) => ({
          id: it.id,
          project: { id: p.id, number: p.number, owner: { login: p.owner }, field: { __typename: "ProjectV2SingleSelectField", id: p.statusFieldId, options: p.options } },
        })));
      return { data: { resource: { __typename: isPr ? "PullRequest" : "Issue", id: holder.nodeId, projectItems: { nodes } } } };
    },
  },
  { // G9
    name: "set item Status",
    match: (q) => q.includes("updateProjectV2ItemFieldValue"),
    run: (c, _q, v) => {
      const p = c.w.allProjects().find((x) => x.id === v.project);
      if (!p) throw new GhExit(1, "gh: Could not resolve to a node with the global id of the project. (HTTP 200)\n");
      const opt = p.options.find((o) => o.id === v.option);
      if (!opt) throw new GhExit(1, "gh: The option id is not valid for this field. (HTTP 200)\n");
      const done = c.w.updateProject(p.owner, p.number, (x) => {
        const it = x.items.find((i) => i.id === v.item);
        if (!it) return false;
        it.status = opt.name;
        return true;
      });
      if (!done) throw new GhExit(1, "gh: Could not resolve to a node with the global id of the item. (HTTP 200)\n");
      return { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: String(v.item) } } } };
    },
  },
];

/** The names of the nine templates, in order (the coverage test checks them against gov's own queries). */
export const TEMPLATE_NAMES: readonly string[] = TEMPLATES.map((t) => t.name);

export function graphql(c: Ctx): Out {
  const qf = c.a.fields.find((f) => f.name === "query");
  if (!qf) throw unsupported("gh api graphql with no query field");
  const vars: Vars = {};
  for (const f of c.a.fields) if (f.name !== "query") vars[f.name] = typedValue(f);
  const hits = TEMPLATES.filter((t) => t.match(qf.value));
  if (hits.length !== 1) {
    const hash = createHash("sha256").update(qf.value).digest("hex").slice(0, 12);
    throw unsupported(hits.length === 0
      ? `this graphql query (sha256:${hash}): ${qf.value.replace(/\s+/g, " ").slice(0, 80)}`
      : `an ambiguous graphql query (sha256:${hash}) matching ${hits.map((h) => h.name).join(" and ")}`);
  }
  return { json: hits[0]!.run(c, qf.value, vars), newline: false };
}
