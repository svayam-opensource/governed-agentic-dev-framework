// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Build and remove the sandbox folder. The steps are the ones the T03 prototype tour proved:
 * git config (every https://github.com/ URL is a local folder), a local bare governance repo seeded from the content
 * this gov carries and configured for the org "Acme", the fake gh launcher, the fake's starting state, and the
 * registry of the sandbox's own gov home. Every process runs through the injected `exec`, with the sandbox env.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createNodeRegistryStore } from "../resolve/registry-store.js";
import { upsertHome } from "../resolve/registry.js";
import { writeLaunchers } from "./fake-gh/launcher.js";
import { Store } from "./fake-gh/store.js";
import { World } from "./fake-gh/world.js";
import { sandboxEnv } from "./env.js";
import { fwd, GOV_REPO, LOGIN, MARKER_FILE, ORG, type Layout } from "./layout.js";

export interface ExecResult { status: number; stdout: string; stderr: string }
export type Exec = (cmd: string, args: readonly string[], o: { cwd?: string; env: NodeJS.ProcessEnv }) => ExecResult;

export interface CreateDeps {
  readonly layout: Layout;
  /** The framework content to seed the governance repo from (the content this gov carries). */
  readonly contentDir: string;
  readonly nodePath: string;
  /** The compiled fake gh entry (fake-gh/main.js). */
  readonly ghEntry: string;
  readonly platform: NodeJS.Platform;
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly exec: Exec;
  readonly now: () => string;
  readonly version: string;
}

export type Built = { ok: true } | { ok: false; why: string };

export function gitconfigText(l: Layout): string {
  return [
    "[user]", "\tname = Sandbox You", "\temail = you@sandbox.invalid",
    "[init]", "\tdefaultBranch = main",
    "[core]", "\tautocrlf = false",
    "[protocol \"file\"]", "\tallow = always",
    `[url "${fwd(l.remotes)}/"]`, "\tinsteadOf = https://github.com/",
    "",
  ].join("\n");
}

/** org-config.yaml for "Acme", from the framework's example file. */
export function renderOrgConfig(example: string): string {
  let cfg = example;
  const set = (k: string, v: string): void => { cfg = cfg.replace(new RegExp(`^${k}:.*$`, "m"), `${k}: "${v}"`); };
  set("org_name", "Acme"); set("org_short_name", "Acme"); set("org_slug", "ACME");
  set("org_repo_url", `https://github.com/${ORG}/${GOV_REPO}.git`); set("github_org", ORG); set("org_gov_repo", GOV_REPO);
  return cfg;
}

/**
 * policies/governance.yaml for the sandbox: the Policy Owner is you, the Check Owner is a DIFFERENT person
 * (`acme-checker`), so gov does not treat the organization as solo and the two-key review is on.
 */
export function renderGovernance(example: string): string {
  let g = example;
  g = g.replace(/(policy_owner:\r?\n\s+email: )"[^"]*"(\r?\n\s+github: )"[^"]*"/, `$1"${LOGIN}@sandbox.invalid"$2"${LOGIN}"`);
  g = g.replace(/(check_owner:\r?\n\s+github: )"[^"]*"/, '$1"acme-checker"');
  return g;
}

/** The Windows .NET Framework C# compiler: the one thing the Windows launcher (gh.exe) is built with. */
export function cscPath(env: NodeJS.ProcessEnv): string {
  return path.join(env.WINDIR ?? env.windir ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
}

function step(d: CreateDeps, env: NodeJS.ProcessEnv, cmd: string, args: string[], cwd?: string): string | null {
  const r = d.exec(cmd, args, { ...(cwd ? { cwd } : {}), env });
  return r.status === 0 ? null : `${cmd} ${args.join(" ")} failed: ${(r.stderr || r.stdout).trim().split("\n").slice(-3).join(" ")}`;
}

/** Create the sandbox. On any failure it removes what it made and says why; it never leaves half a sandbox. */
export function createSandbox(d: CreateDeps): Built {
  const l = d.layout;
  const env = sandboxEnv(l, d.baseEnv, d.platform);
  try {
    const failed = build(d, env);
    if (failed) { removeSandbox(l, true); return { ok: false, why: failed }; }
    return { ok: true };
  } catch (e) {
    removeSandbox(l, true);
    return { ok: false, why: (e as Error).message };
  }
}

function build(d: CreateDeps, env: NodeJS.ProcessEnv): string | null {
  const l = d.layout;
  for (const dir of [l.root, l.home, l.state, l.remotes, l.bin, l.orgDir]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(l.gitconfig, gitconfigText(l));

  // the fake gh (Windows: gh.exe, built with csc; without csc the sandbox does not start)
  const compile = (src: string, out: string): string | null => {
    const exe = cscPath(d.baseEnv);
    if (!fs.existsSync(exe)) return `csc.exe not found at ${exe}`;
    const r = d.exec(exe, ["/nologo", "/target:exe", `/out:${out}`, src], { env });
    return r.status === 0 ? null : (r.stdout + r.stderr).trim();
  };
  const warn = writeLaunchers({ nodePath: d.nodePath, entryPath: d.ghEntry, dir: l.bin, platform: d.platform, compile });
  if (warn.length) return warn.join("; ");

  // the governance repo: the framework content, configured for Acme, committed, pushed to a local bare repo
  const seed = path.join(l.root, "seed-gov");
  fs.cpSync(d.contentDir, seed, { recursive: true });
  const example = path.join(seed, "org-config.example.yaml");
  fs.writeFileSync(path.join(seed, "org-config.yaml"), renderOrgConfig(fs.readFileSync(example, "utf8")));
  const gov = path.join(seed, "policies", "governance.yaml");
  fs.writeFileSync(gov, renderGovernance(fs.readFileSync(gov, "utf8")));
  fs.mkdirSync(path.dirname(l.bareGovRepo), { recursive: true });
  const steps: Array<[string[], string | undefined]> = [
    [["init", "-q", "--bare", "-b", "main", l.bareGovRepo], l.root],
    [["init", "-q", "-b", "main"], seed],
    [["add", "-A"], seed],
    [["commit", "-q", "-m", "Initial commit"], seed],
    [["push", "-q", fwd(l.bareGovRepo), "main"], seed],
    [["clone", "-q", fwd(l.bareGovRepo), l.govRepo], l.root],
  ];
  for (const [args, cwd] of steps) {
    const bad = step(d, env, "git", args, cwd);
    if (bad) return bad;
  }
  fs.rmSync(seed, { recursive: true, force: true });

  // the sandbox's own registry: never the real one
  const store = createNodeRegistryStore({ configDir: l.govDir, home: l.home });
  store.writeHomes(upsertHome(store.readHomes(), ORG, l.govRepo));
  store.writeActiveOrg(ORG);
  fs.writeFileSync(path.join(l.orgDir, "login"), `${LOGIN}\n`);

  // the fake's starting world
  const w = new World({ store: new Store(l.state), now: d.now });
  w.store.write("users.json", { login: LOGIN, id: 1001, name: null, email: null });
  w.store.write(`owners/${ORG}.json`, { next: 1 });
  w.putRepo({
    owner: ORG, name: GOV_REPO, private: true, empty: false, defaultBranch: "main", govRepo: true,
    rootEntries: fs.readdirSync(l.govRepo).filter((n) => n !== ".git"), next: 1, issues: [], prs: [], labels: [],
  });

  // the marker goes LAST: its presence means "a complete sandbox of ours"
  fs.writeFileSync(l.marker, JSON.stringify({ made: d.now(), gov: d.version }) + "\n");
  return null;
}

export type Removed = { ok: true; existed: boolean } | { ok: false; why: string };

/**
 * Delete the sandbox folder, and only that: it must be named `.gov-sandbox` and hold our marker (or be a half-built
 * one of ours, `ours`: the caller has just made it). Anything else is refused; this never deletes a folder it did not make.
 */
export function removeSandbox(l: Layout, ours = false): Removed {
  if (!fs.existsSync(l.root)) return { ok: true, existed: false };
  if (path.basename(l.root) !== ".gov-sandbox") return { ok: false, why: `${l.root} is not a sandbox folder` };
  const looksOurs = ours || fs.existsSync(l.marker) || fs.existsSync(l.gitconfig) || fs.readdirSync(l.root).length === 0;
  if (!looksOurs) return { ok: false, why: `${l.root} exists but gov did not make it (no ${MARKER_FILE}); nothing was deleted` };
  try {
    fs.rmSync(l.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  } catch (e) {
    return { ok: false, why: `could not delete ${l.root}: ${(e as Error).message}. Close any terminal or program using it and run the command again` };
  }
  return { ok: true, existed: true };
}
