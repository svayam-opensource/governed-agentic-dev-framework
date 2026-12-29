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
import { setupTokenValues, substituteTokens, PER_PROJECT_TOKENS } from "../setup/create.js";
import { withAuthorizedAgents, type ApprovedAgent } from "../config/approved-agents.js";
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
  /** The sandbox's practice model program (src/sandbox/fake-model/main.js): approved for `gov rules propose`. */
  readonly modelEntry?: string;
  readonly platform: NodeJS.Platform;
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly exec: Exec;
  readonly now: () => string;
  readonly version: string;
  /** This gov's own entry (cli/bin.js): the sandbox renders the practice rule into the agent files with it. */
  readonly govBin?: string;
  /** The AI agents chosen in the setup preview; recorded in policies/governance.yaml. */
  readonly agents?: readonly ApprovedAgent[];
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
  // a vault is configured (on a name that never resolves), so gov's banner has no "vault not configured" warning to show
  cfg = cfg.replace(/^(\s+vault:) ""/m, '$1 "https://vault.sandbox.invalid"');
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

/** Approve the practice model for `gov rules propose`: gov's own `command` provider runs it (no network, no key). */
export function withPracticeModel(governance: string, nodePath: string, modelEntry: string): string {
  const command = `'"${fwd(nodePath)}" "${fwd(modelEntry)}"'`;
  return governance.replace(/models:\r?\n {2}propose:\r?\n {4}provider: ""\r?\n {4}model: ""\r?\n {2}command: ""/,
    `models:\n  propose:\n    provider: command\n    model: ""\n  command: ${command}`);
}

const TEXT_FILE = /\.(md|ya?ml|txt|json)$/i;

/** Fill the `<TOKEN>`s of every text file of the seeded repository, as `gov setup` does; per-project tokens stay. */
export function fillTokens(dir: string, values: Readonly<Record<string, string>>): void {
  const keep = new Set([...PER_PROJECT_TOKENS].map((t) => t.slice(1, -1)));
  const usable: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) if (!keep.has(k)) usable[k] = v;
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!TEXT_FILE.test(e.name)) continue;
      const before = fs.readFileSync(p, "utf8");
      const after = substituteTokens(before, usable);
      if (after !== before) fs.writeFileSync(p, after);
    }
  };
  walk(dir);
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
  // `gov` itself on PATH inside the sandbox: the person types `gov ...` and gets THIS gov, with nothing defined by hand
  if (d.govBin) {
    const w2 = writeLaunchers({ nodePath: d.nodePath, entryPath: d.govBin, dir: l.bin, platform: d.platform, name: "gov", compile });
    if (w2.length) return w2.join("; ");
  }
  // the shell's prompt says where you are (the sandbox's home is the shell's HOME, so these are read only inside it)
  fs.writeFileSync(path.join(l.home, ".bashrc"), "PS1='[sandbox] \\w \\$ '\n");
  fs.writeFileSync(path.join(l.home, ".zshrc"), "PROMPT='[sandbox] %~ %# '\n");

  // the governance repo: the framework content, configured for Acme, committed, pushed to a local bare repo
  const seed = path.join(l.root, "seed-gov");
  fs.cpSync(d.contentDir, seed, { recursive: true });
  const example = path.join(seed, "org-config.example.yaml");
  fs.writeFileSync(path.join(seed, "org-config.yaml"), renderOrgConfig(fs.readFileSync(example, "utf8")));
  const gov = path.join(seed, "policies", "governance.yaml");
  let governance = renderGovernance(fs.readFileSync(gov, "utf8"));
  if (d.modelEntry) governance = withPracticeModel(governance, d.nodePath, d.modelEntry);
  fs.writeFileSync(gov, d.agents ? withAuthorizedAgents(governance, d.agents) ?? governance : governance);
  const orgText = fs.readFileSync(path.join(seed, "org-config.yaml"), "utf8");
  fillTokens(seed, setupTokenValues(orgText, fs.readFileSync(gov, "utf8"), d.now().slice(0, 10)));
  // NO rules are shipped: the organization's rules come from its own prose (the seeded rules.yaml is empty by design),
  // and the learner writes the first one in the first project, then meets it in the second.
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

  // render the practice rule into the agent files, as a real policy change would, and commit it: `gov rules check` stays green
  if (d.govBin) {
    const built = d.exec(d.nodePath, [d.govBin, "rules", "build"], { cwd: l.govRepo, env });
    if (built.status !== 0) return `gov rules build failed: ${(built.stderr || built.stdout).trim().split("\n").slice(-3).join(" ")}`;
    for (const [args, cwd] of [[["add", "-A"], l.govRepo], [["commit", "-q", "-m", "Render the practice rule"], l.govRepo], [["push", "-q", "origin", "main"], l.govRepo]] as Array<[string[], string]>) {
      const bad = step(d, env, "git", args, cwd);
      if (bad) return bad;
    }
  }
  fs.writeFileSync(path.join(l.orgDir, "login"), `${LOGIN}\n`);

  // the fake's starting world
  const w = new World({ store: new Store(l.state), now: d.now });
  w.store.write("users.json", { login: LOGIN, id: 1001, name: null, email: null });
  w.store.write(`owners/${ORG}.json`, { next: 1 });
  w.putRepo({
    owner: ORG, name: GOV_REPO, private: true, empty: false, defaultBranch: "main", govRepo: true,
    rootEntries: fs.readdirSync(l.govRepo).filter((n) => n !== ".git"), next: 1, issues: [], prs: [], labels: [],
  });

  // the code repository of the third practice project: a tiny site, in a local bare repo that `https://github.com/acme/greeting-site` maps to
  if (d.govBin) {
    const bare = path.join(l.remotes, ORG, `${CODE_REPO}.git`);
    const work = path.join(l.root, "seed-code");
    fs.mkdirSync(work, { recursive: true });
    fs.writeFileSync(path.join(work, "index.html"), "<!doctype html>\n<html><head><title>Acme</title></head>\n<body><h1>Acme</h1></body></html>\n");
    fs.writeFileSync(path.join(work, "README.md"), "# greeting-site\n\nAcme's tiny practice site.\n");
    const codeSteps: Array<[string[], string | undefined]> = [
      [["init", "-q", "--bare", "-b", "main", bare], l.root],
      [["init", "-q", "-b", "main"], work],
      [["add", "-A"], work],
      [["commit", "-q", "-m", "Initial commit"], work],
      [["push", "-q", fwd(bare), "main"], work],
      [["push", "-q", fwd(bare), "main:dev"], work],      // like a real repo: main is the default branch, dev is the one work is cut from
    ];
    for (const [args, cwd] of codeSteps) {
      const bad = step(d, env, "git", args, cwd);
      if (bad) return bad;
    }
    fs.rmSync(work, { recursive: true, force: true });
    w.putRepo({
      owner: ORG, name: CODE_REPO, private: true, empty: false, defaultBranch: "main", govRepo: false,
      rootEntries: ["README.md", "index.html"], next: 1, issues: [], prs: [], labels: [],
    });
  }

  // the practice project is already there, so `gov work` lists it the way it lists a real project
  if (d.govBin) {
    // the first is seeded (ready to work in); the second only has its board, so `gov work` seeds it later, from the
    // governance as it is THEN: a rule the learner writes in the first project is already there when the second starts
    for (const [name, seed, repo] of [[PRACTICE_PROJECT, true, null], [SECOND_PROJECT, false, null], [CODE_PROJECT, false, `${ORG}/${CODE_REPO}`]] as const) {
      const made = d.exec(d.nodePath, [d.govBin, "project", name, ...(repo ? ["--repo", repo] : []), ...(seed ? ["--seed"] : [])], { cwd: l.home, env });
      if (made.status !== 0) return `could not set up the practice project "${name}": ${(made.stderr || made.stdout).trim().split("\n").slice(-3).join(" ")}`;
    }
  }

  // the marker goes LAST: its presence means "a complete sandbox of ours"
  fs.writeFileSync(l.marker, JSON.stringify({ made: d.now(), gov: d.version }) + "\n");
  return null;
}

/** The project every new sandbox starts with. */
export const PRACTICE_PROJECT = "Make the policy ours";
/** The second practice project: ordinary work that the learner's own rule then governs. */
export const SECOND_PROJECT = "Update the user guide";
/** The third: real code work, in a code repository next to the governance repository. */
export const CODE_PROJECT = "Add a greeting page";
export const CODE_REPO = "greeting-site";

export type Removed = { ok: true; existed: boolean } | { ok: false; why: string };

/**
 * Delete the sandbox folder, and only that: it must be named `.gov-sandbox` and hold our marker (or be a half-built
 * one of ours, `ours`: the caller has just made it). Anything else is refused; this never deletes a folder it did not make.
 */
export function removeSandbox(l: Layout, ours = false): Removed {
  if (!fs.existsSync(l.root)) return { ok: true, existed: false };
  if (path.basename(l.root) !== ".gov-sandbox") return { ok: false, why: `${l.root} is not a sandbox folder` };
  const shaped = ["home", "remotes", "state"].every((n) => fs.existsSync(path.join(l.root, n)));   // what a half-deleted sandbox of ours still looks like
  const looksOurs = ours || fs.existsSync(l.marker) || fs.existsSync(l.gitconfig) || shaped || fs.readdirSync(l.root).length === 0;
  if (!looksOurs) return { ok: false, why: `${l.root} exists but gov did not make it (no ${MARKER_FILE}); nothing was deleted` };
  try {
    // the marker goes LAST, so a delete that stops half way (a terminal sitting inside the folder) can be run again
    for (const name of fs.readdirSync(l.root)) {
      if (name !== MARKER_FILE) fs.rmSync(path.join(l.root, name), { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    }
    fs.rmSync(l.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  } catch (e) {
    return { ok: false, why: `could not delete ${l.root}: ${(e as Error).message}. Close any terminal or program using it and run the command again` };
  }
  return { ok: true, existed: true };
}
