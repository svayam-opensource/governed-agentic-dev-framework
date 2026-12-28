// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The sandbox's pretend GitHub: what exists, kept as small JSON files (gov sandbox, plan T02).
 *
 *   users.json                     the one signed-in user
 *   meta.json                      a counter for ids
 *   repos/<owner>__<repo>.json     a repository: issues, pull requests, labels (one number sequence, as on GitHub)
 *   owners/<owner>.json            the next project number for an owner
 *   projects/<owner>__<n>.json     a project board and its items
 *
 * `gov sandbox start` (T04) writes the starting state; the fake gh only changes it through the calls gov makes.
 * Timestamps come from `now`, so tests are exact.
 */
import * as fs from "node:fs";
import { Store } from "./store.js";

export interface UserState { login: string; id: number; name: string | null; email: string | null }
export interface LabelState { name: string; color: string; description: string }
export interface CommentState { id: number; user: string; body: string; createdAt: string }
export interface IssueState {
  number: number; title: string; body: string; state: "OPEN" | "CLOSED";
  labels: string[]; assignees: string[]; comments: CommentState[];
  author: string; createdAt: string; closedAt: string | null; nodeId: string;
}
export interface ReviewState { id: number; user: string; state: "APPROVED" | "COMMENTED" | "CHANGES_REQUESTED" | "DISMISSED"; commit: string; submittedAt: string; body: string }
export interface PullState {
  number: number; title: string; body: string; state: "OPEN" | "CLOSED" | "MERGED";
  head: string; base: string; headSha: string; draft: boolean;
  labels: string[]; assignees: string[]; reviews: ReviewState[]; comments: CommentState[];
  author: string; createdAt: string; mergedAt: string | null; nodeId: string;
}
export interface RepoState {
  owner: string; name: string; private: boolean;
  /** No commits yet: `api repos/o/r/contents` answers 404. */
  empty: boolean;
  defaultBranch: string;
  /** Holds `org-config.yaml` at HEAD: the org probe (G1) lists it as the governance repo. */
  govRepo: boolean;
  rootEntries: string[];
  /** The next issue-or-PR number: they share one sequence. */
  next: number;
  issues: IssueState[];
  prs: PullState[];
  labels: LabelState[];
}
export interface ItemState { id: string; repo: string; number: number; kind: "Issue" | "PullRequest"; status: string | null }
export interface ProjectState {
  owner: string; number: number; id: string; title: string; closed: boolean;
  description: string | null; url: string;
  statusFieldId: string; options: { id: string; name: string }[];
  items: ItemState[];
}

export const ZERO_SHA = "0".repeat(40);
const STATUS_OPTIONS = ["Todo", "In Progress", "Done"];

export interface WorldDeps { store: Store; now?: () => string }

export class World {
  readonly store: Store;
  private readonly clock: () => string;
  constructor(deps: WorldDeps) {
    this.store = deps.store;
    this.clock = deps.now ?? (() => new Date().toISOString());
  }
  now(): string { return this.clock(); }

  me(): UserState {
    return this.store.read<UserState>("users.json", { login: "sandbox-you", id: 1001, name: null, email: null });
  }

  /** A fresh opaque id with a GitHub-looking prefix (`PVT_`, `PVTI_`, `I_`, ...). Unique across the sandbox. */
  nodeId(prefix: string): string {
    const n = this.store.update("meta.json", { n: 0 }, (m) => ++m.n);
    return `${prefix}_sandbox_${n}`;
  }

  // -------------------------------------------------------------------------------------------- repositories
  private repoFile(owner: string, name: string): string { return `repos/${owner.toLowerCase()}__${name.toLowerCase()}.json`; }

  repo(owner: string, name: string): RepoState | null {
    return this.store.read<RepoState | null>(this.repoFile(owner, name), null);
  }
  putRepo(r: RepoState): void { this.store.write(this.repoFile(r.owner, r.name), r); }
  /** Change a repository under its lock; returns what `fn` returns. `null` when the repository does not exist. */
  updateRepo<R>(owner: string, name: string, fn: (r: RepoState) => R): R | null {
    const file = this.repoFile(owner, name);
    return this.store.withLock(file, () => {
      const r = this.store.read<RepoState | null>(file, null);
      if (!r) return null;
      const out = fn(r);
      this.store.write(file, r);
      return out;
    });
  }
  listRepos(): RepoState[] {
    const all: RepoState[] = [];
    const dir = `${this.store.dir}/repos`;
    for (const f of listJson(dir)) all.push(this.store.read<RepoState>(`repos/${f}`, null as unknown as RepoState));
    return all;
  }

  // -------------------------------------------------------------------------------------------- projects
  private projectFile(owner: string, n: number): string { return `projects/${owner.toLowerCase()}__${n}.json`; }

  project(owner: string, n: number): ProjectState | null {
    return this.store.read<ProjectState | null>(this.projectFile(owner, n), null);
  }
  updateProject<R>(owner: string, n: number, fn: (p: ProjectState) => R): R | null {
    const file = this.projectFile(owner, n);
    return this.store.withLock(file, () => {
      const p = this.store.read<ProjectState | null>(file, null);
      if (!p) return null;
      const out = fn(p);
      this.store.write(file, p);
      return out;
    });
  }
  projectsOf(owner: string): ProjectState[] {
    const out: ProjectState[] = [];
    for (const f of listJson(`${this.store.dir}/projects`)) {
      if (f.startsWith(`${owner.toLowerCase()}__`)) out.push(this.store.read<ProjectState>(`projects/${f}`, null as unknown as ProjectState));
    }
    return out;
  }
  allProjects(): ProjectState[] {
    return listJson(`${this.store.dir}/projects`).map((f) => this.store.read<ProjectState>(`projects/${f}`, null as unknown as ProjectState));
  }

  createProject(owner: string, title: string): ProjectState {
    const number = this.store.update(`owners/${owner.toLowerCase()}.json`, { next: 1 }, (o) => o.next++);
    const p: ProjectState = {
      owner, number, id: this.nodeId("PVT"), title, closed: false, description: null,
      url: `https://github.com/orgs/${owner}/projects/${number}`,
      statusFieldId: this.nodeId("PVTSSF"),
      options: STATUS_OPTIONS.map((name) => ({ id: this.nodeId("opt").replace(/^opt_sandbox_/, ""), name })),
      items: [],
    };
    this.store.write(this.projectFile(owner, number), p);
    return p;
  }
}

/** The `.json` files in a folder, sorted; none when the folder does not exist yet. */
function listJson(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; // nothing created yet
    throw e;
  }
}
