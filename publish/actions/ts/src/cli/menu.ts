// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The interactive menu (`gov-work` with no args on a TTY) — a TASK-ORIENTED on-ramp
 * (mirrors the legacy `prj` menu), not a command index. The goal is to get a
 * developer working fast:
 *   Status  → review (list · list-all · status)
 *   Work    → GUIDED flow: pick your project → seed-if-new / continue → session-start
 *   Admin   → curated governance actions (manage · knowledge · onboard · …)
 *   (Help is NOT a menu item — the menu guides; the command line is documented by `gov help <cmd>`.)
 * Rendering + choice-resolution are pure/testable; runMenu delegates the guided
 * flows + command runs to injected handlers. (Enterprise catalog/deploy is a
 * SEPARATE CLI, `gov-cicd` — this menu has no knowledge of it.)
 */
import { askLine, paint, useColor } from "./format.js";
import { STEP_RULE } from "./checklist.js";
import { PREFS, specFor, type PrefSpec } from "../preferences.js";
import { askFns, type AskFns } from "./ask.js";
import * as readline from "node:readline";

export type ContextMode = "project" | "governed" | "none";

export interface MenuContext {
  readonly orgName?: string;
  readonly githubOrg?: string;
  readonly branch?: string;
  readonly user?: string;
  readonly workspaceCount?: number;
  readonly cliVersion?: string;
  /** PROJECT (cwd inside a project) · GOVERNED (org home) · NONE (no workspace). Drives menu adaptation. */
  readonly mode?: ContextMode;
  /** the current project id, when mode === "project". */
  readonly project?: string;
  /** `display.menuHeader` — "once" (the default) or "always". The person's preference. */
  readonly headerEvery?: boolean;
}

/** A command is visible only in these context modes; absent = every mode. See [[context-scoped-menu]]. */
export type Scope = ContextMode;
/** `argHint` = the single positional SUBJECT; `flagArgs` = the named-flag qualifiers (prompted per value).
 *  A `kind:"env"` flag is rendered as a context-scoped picker (PROJECT→local; GOVERNED→dev/uat/prod). */
export interface MenuFlagArg { readonly name: string; readonly hint: string; readonly optional?: boolean; readonly kind?: "env" }
/** When a command's SUBJECT has a discoverable value set, the menu offers a picker instead of free-typing:
 *  `project` → the user's assigned projects; `unit` → the catalog's units (§2 value discovery). */
export type SubjectKind = "project" | "unit" | "preference";
export interface SubCommand {
  readonly cmd: string; readonly desc: string; readonly argHint?: string;
  readonly flagArgs?: readonly MenuFlagArg[];
  readonly subs?: readonly SubCommand[]; readonly scopes?: readonly Scope[];
  readonly subjectKind?: SubjectKind;
  /** The command changes which org is active, so the header would be stale: the menu ends after it (F240). */
  readonly endsMenu?: boolean;
  /** For a `preference` subject: also ask for the new value, offering what the setting accepts (F240). */
  readonly asksValue?: boolean;
}
export type MenuAction =
  | { readonly kind: "guided"; readonly key: "work"; readonly label: string; readonly desc: string; readonly hint: string; readonly scopes?: readonly Scope[] }
  | { readonly kind: "submenu"; readonly key: "admin"; readonly label: string; readonly desc: string; readonly commands: readonly SubCommand[]; readonly scopes?: readonly Scope[] };

/** The FULL main-menu definition (every mode) — gov-work's OWN verbs, and only those. The menu used to
 *  merge submenus discovered from the gov-cicd and do-admin plugins; the three clients each render their
 *  own menu now (adr-three-clients, PRJ-43). Use `visibleActions(ctx)` for the context-filtered list.
 *
 *  The STATUS submenu (list · list-all · status) went on 2026-08-07: who is assigned what, and how a project
 *  is doing, are the WORK-MANAGEMENT system's answers — GitHub's today, Jira's next. gov asks that system;
 *  it does not keep its own view of it. The reads survive inside the work-mgmt port (this menu's own project
 *  picker is one), so nothing is lost except a place to type them. */
export function mainActions(): MenuAction[] {
  return [
    { kind: "guided", key: "work", label: "Work", desc: "Start / continue a project", hint: "pick a project" },
    // ADMIN is the HUMAN's administration, and only that (PRJ-43 walkthrough, 2026-08-07). `manage`,
    // `knowledge`, `onboard` and `add-repo` left: assignment is the work-management system's answer, and
    // the other three are things you ask your agent for. `deps` folded into `doctor`. What remains is what
    // an agent cannot do for you — point this machine at an org, check it, and pull new content.
    //
    // `issue` (#182) is deliberately NOT here, by that same rule: writing down a unit of work is exactly
    // the kind of thing you ask your agent for, and this menu is what you cannot. It is a direct verb.
    { kind: "submenu", key: "admin", label: "Admin", desc: "This machine and this org", commands: [
      // `org` and `doctor` in EVERY context, NONE included (PRJ-121, 2026-09-22). Both were scoped to
      // project/governed, so with no workspace resolved Admin vanished — and with it `org use`, the one way OUT
      // of that state. A walk hit it with two orgs registered and a dead one active.
      { cmd: "org", desc: "governance workspaces — switch / add / list / remove", subs: [
        { cmd: "use", desc: "switch the active org", argHint: "<github_org>", endsMenu: true },
        { cmd: "add", desc: "register a governance workspace", argHint: "<github_org>", flagArgs: [{ name: "home", hint: "gov_repo path, e.g. ~/.acme/gov_repo" }] },
        { cmd: "list", desc: "registered workspaces" },
        { cmd: "remove", desc: "deregister a workspace", argHint: "<github_org>", endsMenu: true },
      ] },
      { cmd: "doctor", desc: "diagnose this machine — git · gh · workspace · versions" },
      { cmd: "preferences", desc: "your settings — agent · picker · colour · logs", subs: [
        { cmd: "list", desc: "every setting, its value, and whether it is yours" },
        // ASKED, NOT TYPED (F240): the setting by number or name, then a value from what it accepts.
        { cmd: "set", desc: "change one", subjectKind: "preference", asksValue: true },
        { cmd: "reset", desc: "back to gov's default", subjectKind: "preference" },
        { cmd: "path", desc: "where the file is" },
      ] },
      // `project` (#182): deciding that a project exists is a person's act (intent stays human) — the one thing on
      // this list you would never ask your agent for. `issue` sits beside it (D16, Policy Owner 2026-10-13): a
      // person files work too, and it travels — inside a project it lands on that project's board.
      { cmd: "project", desc: "create a project — board + anchor issue, assigned to you", argHint: "<name>", scopes: ["governed"],
        flagArgs: [{ name: "repo", hint: "code repos taking part, owner/name[,owner/name]", optional: true }] },
      { cmd: "issue", desc: "create an issue — assigned to you, on the board", scopes: ["governed", "project"],
        flagArgs: [
          { name: "title", hint: "the issue's title" },
          { name: "board", hint: "board number; default: the current project's", optional: true },
          { name: "intent", hint: "intent NN to tag it into, e.g. 03", optional: true },
        ] },
      { cmd: "upgrade", desc: "pull the latest framework content into this org", scopes: ["governed"] },
    ] },
    // HELP LEFT THE MENU (Policy Owner, 2026-09-22). A picker of 24 command names, each answering with one line,
    // taught nothing — and the menu is the guided surface; the command line is documented where it is used,
    // `gov help <cmd>` / `gov <cmd> --help`. The footer points there.
  ];
}

/** True when `scopes` admits `mode`. Absent scopes = universal; unknown mode = show all (non-menu callers). */
function inScope(scopes: readonly Scope[] | undefined, mode: ContextMode | undefined): boolean {
  return !scopes || !mode || scopes.includes(mode);
}

/** The context-filtered action list (HARD-HIDE): drops out-of-scope commands and any submenu left empty.
 *  This is the single source of menu numbering — format / resolve / run all go through it. */
export function visibleActions(ctx: MenuContext): MenuAction[] {
  const mode = ctx.mode;
  const out: MenuAction[] = [];
  for (const a of mainActions()) {
    if (a.kind === "submenu") {
      const commands = a.commands.filter((c) => inScope(c.scopes, mode));
      if (commands.length && inScope(a.scopes, mode)) out.push({ ...a, commands });
    } else if (inScope(a.scopes, mode)) out.push(a);
  }
  return out;
}

/** The env choices offered for a `kind:"env"` flag in this context (PROJECT = local only; else dev/uat/prod). */
export function contextEnvs(mode: ContextMode | undefined): string[] {
  return mode === "project" ? ["local"] : ["dev", "uat", "prod"];
}

/** Human hints for the arg placeholders a leaf command asks for (so `<slug>:` isn't cryptic). */
const ARG_HELP: Record<string, string> = {
  "<slug>": "a short kebab-case name for this item, e.g. deploy-policy (NOT the org slug)",
  "<github-login>": "a GitHub @handle, e.g. @alice",
  "<repo-url>": "the repository URL, e.g. https://github.com/org/repo",
  "<owner>": "the owning team or person",
  "<description>": "a one-line description (wrap in quotes if it has spaces)",
  "<github_org>": "the GitHub org or username",
  "<home-path>": "the gov_repo path, e.g. ~/.acme/gov_repo",
  "<board-url>": "the GitHub Project board URL",
};

/**
 * THE GOV CLIENT IN THE INSTALLER'S COLOURS (PRJ-121 F240, Policy Owner 2026-12-11): a heading in orange, gov's own
 * lines plain, and cyan only for a question (`askLine`). `color` is off by default so a test reads plain text.
 */
const head = (text: string, color: boolean): string => paint(text, "head", color);
const dim = (text: string, color: boolean): string => paint(text, "dim", color);

/** One numbered line: `     1) name   description`, the shape of every level (F240: no table at the top). */
const itemLine = (key: string, name: string, width: number, desc: string): string => `     ${key}) ${name.padEnd(width)}  ${desc}`.trimEnd();

/** The header: who, where, which version, which context. Printed ONCE per menu session (and on `c`). */
export function formatMenuHeader(ctx: MenuContext, color = false): string[] {
  // No org name → the framework's name ONCE, not "X — X" (a walk, 2026-09-22).
  const title = ctx.orgName ? `${ctx.orgName} — Governed Agentic Development Framework` : "Governed Agentic Development Framework";
  const out: string[] = ["", `${head(title, color)} ${dim(`(gov ${ctx.cliVersion ?? "?"})`, color)}`];
  const modeLabel = ctx.mode === "project" ? `PROJECT${ctx.project ? ` (${ctx.project})` : ""}` : ctx.mode === "governed" ? "GOVERNED (org home)" : ctx.mode === "none" ? "no workspace resolved" : undefined;
  const bits = [ctx.githubOrg && `Org: ${ctx.githubOrg}`, ctx.mode === "project" && ctx.branch && `Branch: ${ctx.branch}`, ctx.user && `User: ${ctx.user}`, modeLabel && `Context: ${modeLabel}`].filter(Boolean) as string[];
  if (bits.length) out.push(`  ${bits.join("  ·  ")}`);
  return out;
}

/** The actions + footer — what every return to the main menu shows, under a rule. */
export function formatActionList(ctx: MenuContext): string[] {
  const actions = visibleActions(ctx);
  const width = Math.max(...actions.map((a) => a.label.length), 5) + 2;
  const out: string[] = [STEP_RULE];
  actions.forEach((a, i) => {
    let desc = a.desc.charAt(0).toLowerCase() + a.desc.slice(1);
    if (a.key === "work") {   // adapt the guided flow to the context
      // NONE with orgs REGISTERED is not "set up first" — the fix is choosing one (a walk, 2026-09-22).
      const switchFirst = ctx.mode === "none" && (ctx.workspaceCount ?? 0) > 0;
      // The same line in a project and at the org home (gadf#479, owner 2026-12-28): either way Work ends in a
      // project. Inside one, the menu then offers continuing it first (Enter); the header names it.
      desc = ctx.mode === "project" ? "start or continue a project, or start from issues"
        : switchFirst ? "choose a working org first — press o, or Admin › org"
        : ctx.mode === "none" ? "set up a workspace first — gov setup" : "start or continue a project, or start from issues";
    }
    out.push(itemLine(String(i + 1), a.label, width, desc));
  });
  out.push("     o) switch org   c) context   0) exit",
    "  Command line: `gov help` · `gov <command> --help`");
  return out;
}

/** The whole first screen: header + actions. */
export function formatMainMenu(ctx: MenuContext, color = false): string[] {
  return [...formatMenuHeader(ctx, color), ...formatActionList(ctx)];
}

/** One sub-level: its breadcrumb heading, its commands, and the way back (F240). */
export function formatLevel(trail: readonly string[], cmds: readonly SubCommand[], color = false): string[] {
  const width = Math.max(...cmds.map((c) => c.cmd.length));
  return ["", head(trail.join(" › "), color), ...cmds.map((c, i) => itemLine(String(i + 1), c.cmd, width, c.desc)), "     0) back"];
}

/** What a setting accepts, as the value question offers it: `[auto | always | never]`, `[true | false]`, `[5–50]`. */
export function prefChoices(spec: PrefSpec): string {
  if (spec.kind === "enum") return `[${(spec.values ?? []).join(" | ")}]`;
  if (spec.kind === "boolean") return "[true | false]";
  if (spec.kind === "number") return `[${spec.min ?? ""}–${spec.max ?? ""}]`;
  return "";
}

/** A setting by its number in the listing or its name; null = no such setting. */
export function pickPreference(input: string): PrefSpec | null {
  const n = Number(input);
  if (Number.isInteger(n) && n >= 1 && n <= PREFS.length) return PREFS[n - 1]!;
  return specFor(input) ?? null;
}

/** The last word on leaving the menu, so the way back is on the screen. */
export const BYE = (color = false): string[] => ["", `  Bye. Start again any time with:  ${paint("gov", "ask", color)}`, ""];

export type TopChoice =
  | { readonly kind: "action"; readonly action: MenuAction }
  | { readonly kind: "org" }
  | { readonly kind: "context" }
  | { readonly kind: "quit" }
  | { readonly kind: "unknown" };

export function resolveTopChoice(input: string, ctx: MenuContext = {}): TopChoice {
  const t = input.trim().toLowerCase();
  if (t === "0" || t === "q" || t === "") return { kind: "quit" };
  if (t === "o") return { kind: "org" };
  if (t === "c") return { kind: "context" };
  const actions = visibleActions(ctx);
  const n = Number(t);
  if (Number.isInteger(n) && n >= 1 && n <= actions.length) return { kind: "action", action: actions[n - 1] };
  const byName = actions.find((a) => a.label.toLowerCase() === t || ("key" in a && a.key === t));
  return byName ? { kind: "action", action: byName } : { kind: "unknown" };
}

/** The shared prompt/print the guided flows use (from runMenu's readline). */
export interface MenuIo {
  readonly prompt: (q: string) => Promise<string>;
  readonly print: (l: string) => void;
  /**
   * The same reader, with a hidden variant for a key (#213).
   *
   * The menu's readline stays open for the whole loop, so anything it hands off to must ask
   * THROUGH it. A handler that opened its own reader raced this one for the same keystrokes
   * and lost — the sign-in choice answered itself and an adopter fell through to a browser
   * screen they could not use.
   */
  readonly ask: AskFns;
}

/** Handlers the readline loop delegates to (all injected → testable). */
export interface MenuHandlers {
  /** Run a command chosen from a submenu (delegates to the CLI). */
  readonly runCommand: (argv: readonly string[]) => Promise<number> | number;
  /** The guided Work flow (pick project → seed/continue → session-start). */
  readonly runWork: (io: MenuIo) => Promise<number>;
  /** Switch the active org. */
  readonly switchOrg: (org: string) => Promise<number> | number;
  /** Registered governance workspaces — for the org switcher (so the user picks, not types the exact name). */
  readonly listOrgs: () => readonly { readonly org: string; readonly home: string }[];
  /** Discoverable subject value sets for the pickers (§2). Called on demand (a `gh` call may be slow). */
  readonly listMyProjects?: () => readonly string[];
}

/** Resolve a numbered or typed choice against a list of (sub)commands. */
function pickCmd(cmds: readonly SubCommand[], input: string): SubCommand | null {
  const idx = Number(input) - 1;
  return Number.isInteger(idx) && idx >= 0 && idx < cmds.length ? cmds[idx] : cmds.find((c) => c.cmd === input) ?? null;
}

/** A level's answer: "go up one level", or the exit code of what it ran. */
const BACK = Symbol("back");
type LevelResult = number | typeof BACK;

/** Pick one of `items` by number or exact name; null = unknown. */
function pickFrom<T>(items: readonly T[], input: string, name: (t: T) => string): T | null {
  const idx = Number(input) - 1;
  return Number.isInteger(idx) && idx >= 0 && idx < items.length ? items[idx]! : items.find((t) => name(t) === input) ?? null;
}

/**
 * NAVIGATION IS A STACK (PRJ-121, 2026-09-22). Every sub-menu used to `continue` the MAIN loop, so `0`, an
 * unknown answer, or finishing anything at depth two landed on the main menu. Now each level is its own
 * loop: `0` (or Enter) returns to the level above, an unknown answer asks again at the SAME level.
 *
 * THE HEADER PRINTS ONCE. It was redrawn on every return to the main menu; now the action list is, and
 * `c` shows the context again. A context change (an org switch) ends the menu, so the header is never stale.
 */
export async function runMenu(ctx: MenuContext, h: MenuHandlers): Promise<number> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const ask = (q: string): Promise<string> => new Promise((res) => rl.question(askLine(q), res));
  const w = (l: string): void => void process.stderr.write(`${l}\n`);
  const color = useColor({ isTty: process.stderr.isTTY === true, env: process.env });
  const isBack = (x: string): boolean => x === "0" || x === "";

  /** A leaf: ask for its subject and flags, then run it. BACK when a picker is backed out of or a value refused. */
  const runLeaf = async (cmdPath: readonly string[], leaf: SubCommand): Promise<LevelResult> => {
    // Ask for the SUBJECT (one verbatim value), then each flag qualifier (each its own verbatim line —
    // no whitespace splitting, so a multi-word --description survives; CLI conventions §3).
    const extra: string[] = [];
    if (leaf.argHint || leaf.flagArgs?.length || leaf.subjectKind) { w(""); w(`  ${cmdPath.join(" ")} — ${leaf.desc}`); }
    // GOVERNED (org-home) has no current project, so `manage assign/unassign` must target a board explicitly.
    if (ctx.mode === "governed" && cmdPath[0] === "manage" && (leaf.cmd === "assign" || leaf.cmd === "unassign")) {
      const bn = (await ask("  board number to manage (see `manage list`): ")).trim();
      if (!/^\d+$/.test(bn)) { w("  a numeric board number is required"); return BACK; }
      extra.push("--board", bn);
    }
    // SUBJECT: a discoverable subject (unit / project) → pick from a list (§2 value discovery); else free-text.
    if (leaf.subjectKind === "preference") {
      // ASKED, NOT TYPED (F240): every setting numbered, then its value from what it accepts.
      PREFS.forEach((p, i) => w(`    ${String(i + 1).padStart(2)}) ${p.key}`));
      for (;;) {
        const pick = (await ask("  Which setting? (number or name): ")).trim();
        if (isBack(pick)) return BACK;
        const spec = pickPreference(pick);
        if (spec) { extra.push(spec.key); if (leaf.asksValue) {
          const v = (await ask(`  New value ${prefChoices(spec)}: `)).trim();
          if (!v) return BACK;
          extra.push(v);
        } break; }
        w("  no such setting — a number from the list, or its name");
      }
    } else if (leaf.subjectKind === "project" && ctx.mode === "project" && ctx.project) {
      extra.push(ctx.project);   // inside a project → operate on THIS one, no prompt
      w(`  project: ${ctx.project}  (current)`);
    } else if (leaf.subjectKind) {
      w(`  ⏳ loading ${leaf.subjectKind}s…`);
      const items = h.listMyProjects?.() ?? [];
      if (!items.length) { w(`  no ${leaf.subjectKind}s available to pick — is the workspace configured?`); return BACK; }
      for (;;) {
        w(`  Select a ${leaf.subjectKind}:`);
        items.forEach((it, i) => w(`    ${String(i + 1).padStart(2)}) ${it}`));
        w("     0) back");
        const pick = (await ask("  Choose: ")).trim();
        if (isBack(pick)) return BACK;
        const chosen = pickFrom(items, pick, (x) => x);
        if (chosen) { extra.push(chosen); break; }
        w("  unknown choice");
      }
    } else if (leaf.argHint) {
      const hint = ARG_HELP[leaf.argHint];
      if (hint) w(`    ${leaf.argHint.padEnd(16)} ${hint}`);
      const v = (await ask(`  ${leaf.argHint}: `)).trim();
      if (v) extra.push(v);
    }
    for (const fa of leaf.flagArgs ?? []) {
      if (fa.kind === "env") {   // context-scoped picker — no free-typing an env (value discovery, §2)
        const envs = contextEnvs(ctx.mode);
        if (envs.length === 1) { extra.push(`--${fa.name}`, envs[0]!); w(`  --${fa.name}: ${envs[0]}  (only choice in this context)`); continue; }
        w(`  --${fa.name} (${fa.hint}):`);
        envs.forEach((e, i) => w(`    ${i + 1}) ${e}`));
        const pick = (await ask("  Choose: ")).trim();
        const e = pickFrom(envs, pick, (x) => x);
        if (e) extra.push(`--${fa.name}`, e);
        else if (!fa.optional) { w(`  unknown env '${pick}' — choose ${envs.join(" · ")}`); return BACK; }   // never run a broken command
        continue;
      }
      const v = (await ask(`  --${fa.name} (${fa.hint})${fa.optional ? " [optional, blank to skip]" : ""}: `)).trim();
      if (v) extra.push(`--${fa.name}`, v);
    }
    const code = await h.runCommand([...cmdPath, ...extra]);
    // AFTER A COMMAND, THE SAME LEVEL AGAIN (F240): the menu used to end here and drop the person at the shell.
    // A command that changes the active org still ends it — the header it would redraw is now wrong.
    if (leaf.endsMenu) return code;
    w(STEP_RULE);
    return BACK;
  };

  /** A list of commands at one level. A command with `subs` opens the next level; `0` comes back here. */
  const runLevel = async (trail: readonly string[], cmds: readonly SubCommand[], path: readonly string[]): Promise<LevelResult> => {
    for (;;) {
      for (const l of formatLevel(trail, cmds, color)) w(l);
      const input = (await ask("  Choose: ")).trim();
      if (isBack(input)) return BACK;
      const chosen = pickCmd(cmds, input);
      if (!chosen) { w("  unknown choice"); continue; }
      const r = chosen.subs?.length
        ? await runLevel([...trail, chosen.cmd], chosen.subs, [...path, chosen.cmd])
        : await runLeaf([...path, chosen.cmd], chosen);
      if (r !== BACK) return r;        // the menu is ending (an org change); BACK → show THIS level again
    }
  };

  try {
    let header = true;
    for (;;) {
      if (!header && !ctx.headerEvery) w("");
      for (const l of header || ctx.headerEvery ? formatMainMenu(ctx, color) : formatActionList(ctx)) w(l);
      header = false;
      const top = resolveTopChoice(await ask("  Choose: "), ctx);
      if (top.kind === "quit") { for (const l of BYE(color)) w(l); return 0; }
      if (top.kind === "unknown") { w("  unknown choice"); continue; }
      if (top.kind === "context") { header = true; continue; }
      if (top.kind === "org") {
        const orgs = h.listOrgs();
        if (orgs.length === 0) { w("  No governance workspaces registered. Add one via Admin → org → add."); continue; }
        for (;;) {
          w(""); w(head("Switch org", color));
          orgs.forEach((o, i) => w(`    ${String(i + 1).padStart(2)}) ${o.org.padEnd(20)} ${o.home}`));
          w("     0) back");
          const pick = (await ask("  Choose: ")).trim();
          if (isBack(pick)) break;
          const chosen = pickFrom(orgs, pick, (o) => o.org);
          if (chosen) return await h.switchOrg(chosen.org);
          w("  unknown choice");
        }
        continue;
      }
      const a = top.action;
      if (a.kind === "guided") {
        const io: MenuIo = { prompt: ask, print: w, ask: askFns(rl, ask) };
        return await h.runWork(io);
      }
      // submenu → pick a command → run. Commands are already context-filtered (hard-hide), so no guard here.
      const r = await runLevel([a.label], a.commands, []);
      if (r !== BACK) return r;
    }
  } finally {
    rl.close();
  }
}
