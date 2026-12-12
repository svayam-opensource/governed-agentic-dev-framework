// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The four `gov ide` calls. This is the plugin's only way to learn or change anything: it asks gov what to
 * show and tells gov what to do (F197 principle: the plugin holds no rules).
 */
import { readAnswer, type AgentsAnswer, type OpenAnswer, type Outcome, type ProjectsAnswer, type StatusAnswer } from "./contract";
import type { ProcessRunner } from "./runner";

/** Project and agent ids gov hands out. Anything else is refused before it reaches a command line. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface GovClientOptions {
  /** The executable; `gov` on PATH by default. */
  readonly gov?: string;
  readonly onStderr?: (chunk: string) => void;
}

export class GovClient {
  constructor(private readonly runner: ProcessRunner, private readonly opts: GovClientOptions = {}) {}

  get executable(): string {
    return this.opts.gov && this.opts.gov.trim() ? this.opts.gov.trim() : "gov";
  }

  private async call<T>(args: readonly string[], timeoutMs: number): Promise<Outcome<T>> {
    const r = await this.runner.run(this.executable, ["ide", ...args], { timeoutMs, onStderr: this.opts.onStderr });
    return readAnswer<T>(r);
  }

  status(): Promise<Outcome<StatusAnswer>> {
    return this.call(["status"], 60_000);
  }

  /** `--check-access` costs one GitHub call per board, so it is asked for, not the default. */
  projects(checkAccess = false): Promise<Outcome<ProjectsAnswer>> {
    return this.call(checkAccess ? ["projects", "--check-access"] : ["projects"], 120_000);
  }

  agents(): Promise<Outcome<AgentsAnswer>> {
    return this.call(["agents"], 60_000);
  }

  /**
   * `open` clones (and, with `seed`, starts) a project. `seed` is passed only when the caller has the person's
   * yes — see flows.ts; this method does not decide it.
   */
  open(project: string, opts: { readonly seed?: boolean; readonly agent?: string } = {}): Promise<Outcome<OpenAnswer>> {
    if (!ID.test(project)) throw new Error(`not a project id: ${project}`);
    if (opts.agent !== undefined && !ID.test(opts.agent)) throw new Error(`not an agent id: ${opts.agent}`);
    const args = ["open", project];
    if (opts.seed) args.push("--seed");
    if (opts.agent) args.push(`--agent=${opts.agent}`);
    // Cloning every linked repo can take a while on a slow line.
    return this.call(args, 30 * 60_000);
  }
}
