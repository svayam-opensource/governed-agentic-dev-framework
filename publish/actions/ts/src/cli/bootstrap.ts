// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * FIRST RUN — from a bare machine to a registered org, in one command (PRJ-43 walkthrough, 2026-08-07).
 *
 * `gov` on a machine with no `org_registry` used to print *"no gov workspace resolved — run `gov setup` /
 * `gov org use`"*: two verbs taught at the moment of failure, and the work handed back. It now asks the one
 * question it actually needs — which governance repo? — and does the rest.
 *
 * ## The order, and why it is that order
 *
 * `gov_home` lives at `~/.gov/<org_slug>/gov_repo`, and **`org_slug` is inside the repo being cloned**. So the
 * destination cannot be computed before the clone exists. Cloning to a temp location and then placing it is
 * not a workaround: the alternative is deriving a slug from the URL and letting `org-config.yaml` disagree
 * with the path it lives at — a second copy of a value, with nothing comparing them, which is the shape
 * behind most of this project's defects.
 *
 * ## Joining versus founding
 *
 * After the clone, exactly one question decides everything: **does it already have `org-config.yaml`?**
 *
 *   yes → JOINING. ~Everyone. The org's identity exists; a newcomer must never be prompted to author it,
 *         because those answers are committed to a repo the whole org reads.
 *   no  → FOUNDING. Once, by one person. This is what `setup` is, and the only path that reaches it.
 *
 * That conditional is why `setup` needs no refuse-on-exists guard: the flow never reaches it for a repo that
 * is already configured.
 *
 * ## With no terminal
 *
 * Print and exit. First run is a human act, once per machine (Policy Owner, 2026-08-07). The accepted
 * consequence is that a fresh CI runner cannot onboard itself; everything downstream IS non-interactive, so
 * if that ever bites, the fix is one flag rather than a redesign.
 */

import * as path from "node:path";
import { paint } from "./format.js";
import { stepHeading, stepEnding } from "./checklist.js";
import { phase } from "../log.js";
import { approvalSummary } from "./approve-agents-step.js";
import { askOrgInterview, InterviewRefused, InterviewStopped, type SetupPreAnswers } from "../setup/interview.js";
import { askJoinInterview, cloneTargetFor, JoinRefused } from "../setup/join-interview.js";
import type { OrgConfigValues } from "../setup/setup.js";
import type { PickerTerminal } from "./picker.js";
import { olderFrameworkLines, type FrameworkCurrency, type PolicyOwnerFacts } from "../maintain/framework-currency.js";

/** What the bootstrap must do next. Pure data — the caller performs it. */
export type BootstrapStep =
  /** nothing to do: an org is registered and active. */
  | { readonly kind: "ready"; readonly org: string }
  /** registered orgs exist but none is active — pick one (or `--org`). */
  | { readonly kind: "choose"; readonly orgs: readonly string[] }
  /** nothing registered: ask for the governance repo and clone it. */
  | { readonly kind: "clone" }
  /** no terminal, and something needs asking. */
  | { readonly kind: "blocked"; readonly reason: string };

export interface RegistryFacts {
  /** orgs already registered on this machine. */
  readonly orgs: readonly string[];
  /** the active org, if one is selected. */
  readonly active: string | null;
  /** is there a terminal to ask in? */
  readonly interactive: boolean;
}

/**
 * The rung the machine is on. Deliberately does NOT look at the filesystem or the network — the caller
 * supplies what it knows, so every branch is decidable in a test.
 */
export function nextStep(f: RegistryFacts): BootstrapStep {
  if (f.active && f.orgs.includes(f.active)) return { kind: "ready", org: f.active };
  if (f.orgs.length === 1) return { kind: "ready", org: f.orgs[0]! };   // one org, none active → it is the answer
  if (f.orgs.length > 1) {
    return f.interactive
      ? { kind: "choose", orgs: f.orgs }
      : { kind: "blocked", reason: `${f.orgs.length} organizations are registered and none is active (${f.orgs.join(", ")}) — choose one with \`gov org use <org>\`, or run \`gov\` in a terminal.` };
  }
  return f.interactive
    ? { kind: "clone" }
    : { kind: "blocked", reason: "no organization is registered on this machine yet — run `gov` in a terminal to set one up." };
}

/**
 * Where a freshly cloned governance repo belongs: `~/.gov/<org_slug>/gov_repo`.
 *
 * Under `~/.gov/`, not `~/.<slug>/` (#186). Three parts of this tool had three
 * answers: `create.ts` placed a NEW workspace at `~/.gov/<slug>/gov_repo`, the
 * registry that maps orgs to homes lives at `~/.gov/workspaces`, and this — the
 * JOINING path — put the clone at `~/.<slug>/gov_repo`. So founding and joining
 * the same organization on the same machine produced two different layouts.
 *
 * `~/.gov/` as the root is also what makes more than one governed organization
 * workable: every org is a sibling directory next to the registry that enumerates
 * them, instead of being scattered across the home directory with nothing to list.
 *
 * The slug is read from the clone's own `org-config.yaml`, so a JOINER lands exactly where the org says,
 * not where a URL suggested. A FOUNDER has no config yet, so the caller passes the slug the setup questions
 * produced — same rule, later input.
 *
 * Lower-cased, because the slug is authored uppercase (`SVM`) while the directory is not (`~/.svm`) — the
 * same pairing `org_slug` / `org_slug_lower` already makes inside org-config.yaml.
 */
export function govHomeFor(homeDir: string, orgSlug: string, join: (...p: string[]) => string = path.join): string {
  return join(homeDir, ".gov", orgSlug.toLowerCase(), "gov_repo");
}

/** `git@github.com:Svayamtech/svm-prj-work.git` / `https://github.com/Svayamtech/svm-prj-work` → `svm-prj-work`. */
export function repoNameFromUrl(url: string): string | null {
  const m = /([^/\\:]+?)(?:\.git)?[/\\]?$/.exec(url.trim());   // `\` too: a local path on Windows
  return m?.[1] ?? null;
}

/** Is this a plausible clone URL? A typo'd answer should fail HERE, not inside git's output. */
export function looksLikeRepoUrl(s: string): boolean {
  const t = s.trim();
  if (!t) return false;
  return /^(https?:\/\/|git@|ssh:\/\/)/.test(t) && /[/:][^/:]+\/[^/:]+/.test(t);
}

/**
 * A clone URL for a repo gov found itself, shown as the default the user can override (#197).
 *
 * https rather than ssh because it is the one that works on a machine that has only done what the
 * checklist asked — `gh auth login`, no key generated, no key uploaded. It is a DEFAULT, not a
 * decision: someone whose org requires ssh edits the line. The clone itself prefers `cloneRepo`
 * (`gh repo clone`), which resolves protocol and credentials the way `gov setup` already does.
 */
export function cloneUrlFor(nameWithOwner: string): string {
  return `https://github.com/${nameWithOwner}.git`;
}

/** What gov knows about an organization's existing governance repos (#197). */
export interface GovernanceProbe {
  /** `owner/repo` for every repo in the org that declares an `org-config.yaml`. */
  readonly repos: readonly string[];
  /** false = the probe could not run. Say NOTHING then — a guess here is a forked policy. */
  readonly verified: boolean;
}

/** Where the repo to join came from: a URL the user typed, or one gov derived from `owner/repo`. */
interface CloneSource {
  readonly url: string;
  /** The authorized agent the joiner chose at Q3, carried to the work flow they are offered. */
  readonly agent?: string;
  /** `owner/repo` when gov found it, null when the user typed a URL gov cannot attribute. */
  readonly nameWithOwner: string | null;
}

/**
 * What the first run asks before anything else (#186).
 *
 * The prompt used to ask for a governance repo clone URL. Only a JOINER can answer
 * that: an adopter's governance repo does not exist yet — `gov setup <org>/<repo>`
 * is what creates it. So the first question was answerable by roughly half the
 * people who reached it, and the other half went looking for a repository that was
 * never going to be found.
 *
 * Asking the ROLE first is not an extra step; it is the step that decides which
 * question is worth asking. And because "which am I?" is a fair thing not to know,
 * C is a real answer rather than a way of saying no.
 */
export type FirstRunRole = "adopter" | "joiner" | "explain";

/** The two roles adoption can END in. "explain" is a request for help, not a destination. */
export type AdoptionRole = "adopter" | "joiner";

export function parseRole(answer: string): FirstRunRole | null {
  switch (answer.trim().toUpperCase()) {
    case "A": case "ADOPTER": return "adopter";
    case "B": case "JOINER":  return "joiner";
    case "C": case "?":       return "explain";
    default: return null;
  }
}

/**
 * The question, coloured or not (#204). A LETTER IS THE ANSWER, so the letters are what the
 * eye has to find — bold makes them findable and the layout still works without it. The
 * explanation of each option stays plain: it is what you read, not what you pick.
 */
export function roleQuestion(color = false): readonly string[] {
  return [
    paint("Your organization", "head", color),
    "",
    `  ${paint("A.", "ask", color)} I am an ADOPTER \u2014 I want to start using the governance framework for my organization.`,
    `  ${paint("B.", "ask", color)} I am a JOINER \u2014 my organization already uses it, and I want to start working under it.`,
    `  ${paint("C.", "ask", color)} I am not sure. Explain this to me before I decide.`,
    "",
  ];
}

/** The plain form, kept because tests and any non-terminal caller want exactly this. */
export const ROLE_QUESTION: readonly string[] = roleQuestion(false);

/**
 * Shown for C, and again after any unrecognised answer. Deliberately explains
 * GitHub organizations too: the framework is adopted per ORGANIZATION, and a
 * newcomer who thinks their personal account is their organization will adopt into
 * the wrong place — a mistake nothing downstream can detect.
 */
export const ROLE_EXPLANATION: readonly string[] = [
  "",
  "Definitions",
  "",
  "  The FRAMEWORK",
  "    The open-source governed agentic development framework, by Svayam Infoware Pvt. Ltd.",
  "    https://github.com/svayam-opensource/governed-agentic-dev-framework",
  "    You never clone it yourself. The tool copies what it needs.",
  "",
  "  An ORGANIZATION",
  "    A shared GitHub workspace where a business or team collaborates across many",
  "    projects and owns repositories together. It is NOT your user account.",
  "    You cannot log in to an organization; you sign in as yourself, and from there",
  "    you reach the organizations you created or were invited to:",
  "",
  "        You ──────── Org 1        (you created it)",
  "            ├─────── Org 2",
  "            └─────── Org 3",
  "",
  "        Someone else ─── Org A",
  "                     └── Org 1    (invited by you)",
  "",
  "  ONE organization, ONE adoption",
  "    The framework is adopted once per organization. An organization cannot be run",
  "    by two sets of governing rules at the same time — its projects answer to one",
  "    set of policies, or the policies mean nothing.",
  "",
  "You are a JOINER (choose B) if",
  "  · someone has already adopted the framework for your organization;",
  "  · you will need your organization's governance repo details to join — ask your",
  "    governance administrator for them before you continue.",
  "",
  "You are an ADOPTER (choose A) if",
  "  · nobody has adopted the framework for your organization yet;",
  "  · you want to adopt it for your organization;",
  "  · you are willing to act as its governance administrator. You will be walked",
  "    through what that means during setup and review.",
  "",
];

/**
 * What someone is told when they answered ADOPTER for an organization that is already governed (#197).
 *
 * This is not a refusal, and must not read like one. They answered the role question truthfully with
 * what they knew; gov then went and looked, and found out otherwise. The only thing that has changed
 * is which of the two paths they are on — so the screen says that, names the repository, and offers
 * the path they are actually on. Being told "no" and handed a shell command was the old behaviour, and
 * the command it handed them could not produce a working machine.
 */
export function alreadyGovernedNotice(org: string, repos: readonly string[], color = false): readonly string[] {
  const rule = "=".repeat(88);
  const lines: string[] = [
    "",
    rule,
    `  ${paint(`${org} is already governed`, "head", color)}`,
    rule,
    "",
  ];
  if (repos.length === 1) {
    lines.push(`  Governance repository:  ${repos[0]}`);
  } else {
    lines.push(`  ${org} has ${repos.length} governance repositories:`);
    repos.forEach((r, i) => lines.push(`    ${i + 1}) ${r}`));
  }
  lines.push(
    "",
    "  An organization is adopted once. A second governance repository would fork its",
    "  policy — two sets of rules over the same projects, and nothing to say which one",
    "  governs. So nothing will be created here.",
    "",
    "  Which means you are a JOINER, not an adopter. That is a smaller job, and gov can",
    "  do all of it: clone what your organization already decided, put it where every",
    "  other tool expects to find it, and register it on this machine.",
    "",
  );
  return lines;
}

/** The org identity a governance repo declares about itself. */
export interface OrgIdentity {
  readonly org: string;
  readonly orgSlug: string;
}

/**
 * Everything the first run touches that is not a decision: the network, the disk, the registry, the
 * terminal. Injected so the whole flow below is decidable in a test — no clone, no home directory.
 */
export interface FirstRunIo {
  readonly facts: RegistryFacts;
  /**
   * May this run's output carry ANSI (#204)? Decided by the CALLER, because these lines go to
   * STDERR — which is a different stream from the one every other screen is gated on, and can
   * be redirected on its own.
   */
  readonly color?: boolean;
  /** the user's home directory — `gov_home` is derived from it, never from cwd. */
  readonly homeDir: string;
  prompt(question: string, def: string): Promise<string>;
  /** progress + errors. stdout stays free for whatever the real command prints. */
  print(line: string): void;
  /** a fresh empty directory to clone into. */
  tempDir(): string;
  /** clone `url` into `dest`; throw with git's own message when it fails. */
  clone(url: string, dest: string): void;
  /**
   * Clone `owner/repo` with `gh`, which resolves the protocol and the credentials — the same
   * mechanism `gov setup` uses for the repo it creates. Used only for a repo GOV found, never for a
   * URL the user typed. Optional: without it the derived https URL goes through `clone`.
   */
  cloneRepo?(nameWithOwner: string, dest: string): void;
  /**
   * Does this GitHub organization already have a governance repo (#197)?
   *
   * Asked BEFORE the questions only an adopter can answer, because the answer decides whether those
   * questions are worth asking. Optional: absent means "do not probe", and the flow is as it was —
   * `preflight` still refuses to create a second one either way.
   */
  probeGovernance?(org: string): GovernanceProbe;
  /**
   * Organizations the signed-in GitHub account belongs to, offered as a numbered list at the
   * one question both interviews ask.
   *
   * A CONVENIENCE, NEVER A GATE. It needs the `read:org` scope and returns only what the token
   * can see, so an organization can be real, correct, and absent. Absent means "gov cannot
   * help here", never "that is not your organization" — the #197 discipline, applied to a
   * different probe.
   */
  listMyOrgs?(): readonly string[];
  /**
   * The agents an organization has authorized, read from its governance repo BEFORE the clone,
   * so the joiner's Q3 can sit with the other questions. null when gov cannot tell — including
   * an organization whose policy simply has no list, where offering the framework's own
   * catalogue would present gov's defaults as the org's policy.
   */
  approvedAgentsIn?(org: string, repo: string): readonly { readonly id: string; readonly default?: boolean }[] | null;
  /** the repo's declared identity, or null when it has none yet (→ FOUNDING). */
  readIdentity(repoDir: string): OrgIdentity | null;
  /** does anything already live here? Placing must never overwrite an existing home. */
  exists(dir: string): boolean;
  /** move the clone to its final home. */
  place(from: string, to: string): void;
  /** best-effort cleanup of a temp clone. */
  discard(dir: string): void;
  /** author `org-config.yaml` in a repo that has none — the FOUNDING path (`gov setup`). */
  found(repoDir: string): Promise<OrgIdentity | null>;
  /**
   * The ADOPTER path: create the organization's governance repo from the template
   * and configure it — i.e. `gov setup <org>/<repo>`. Returns its exit code.
   *
   * `pre` carries the answers the interview already collected, so nothing downstream
   * asks again. Every question now precedes creation (see setup/interview.ts), and a
   * second prompt for a settled fact is how the slug came to have two answers (#159
   * finding 1a).
   */
  createWorkspace(target: string, pre?: SetupPreAnswers): Promise<number>;
  /**
   * Defaults for the org interview, derived from the environment (gh user, git email,
   * today). Injected because only the caller knows those facts. Absent means the
   * interview offers no defaults, which is usable but joyless.
   */
  deriveOrgDefaults?: (partial: Partial<OrgConfigValues>) => OrgConfigValues;
  /**
   * Can this environment record an approved-agent list? Gates whether Q3 (the agents) is asked at all.
   *
   * IT WAS A WRITER, AND THE WRITE WAS ALREADY DONE. This used to be
   * `approveAgents(agents) => boolean`, called after `createWorkspace` returned, and a walk on
   * 2026-09-12 showed it printing "✗ Could not write llm-governance.md" on a successful
   * adoption. Nothing had failed: `createWorkspace` records the list before its own commit
   * (main.ts, #196), so this second call re-rendered an identical block, and
   * `withApprovedAgents` correctly returns null when nothing would change — which this branch
   * read as "could not write". A false alarm on the one governance decision in adoption is
   * worse than no message, because the adopter's next move is to fix something that is not
   * broken. There is only ever one writer now, and it is the one that can also commit.
   */
  recordsApprovals?: boolean;
  /** The terminal the interview's picker may take for arrow keys (F158). Absent = numbered prompts. */
  terminal?: PickerTerminal | null;
  /** The organization's display name on GitHub, for the names the interview no longer asks (F158). */
  orgDisplayName?: (org: string) => string | null;
  /** May `gov_repo` be created in this organization? Null = yes; otherwise the refusal's lines (F158). */
  checkRepoName?: (org: string, repo: string) => readonly string[] | null;
  /**
   * Build the practice project — "Make the policy ours" — and return the lines to print (F136; #186 before it).
   * ADOPTER PATH ONLY, and asked nothing: a joiner's first project is one they are assigned to.
   */
  createStarterProject?: () => readonly string[] | Promise<readonly string[]>;
  /**
   * The whole checklist, ticked, at the true end of the run (#186).
   *
   * The role is PASSED, not assumed. It used to be hardcoded to "adopter", so a joiner who finished
   * cleanly was shown the founding steps against their own name — a list of things they must not do
   * (#197). Step 8 is the one item that differs, and the caller is the only one who knows which
   * branch was actually walked.
   */
  finalStatus?: (role: AdoptionRole) => readonly string[];
  /**
   * F239 (2026-12-11): the closing greeting — "Install is now finished", the reminders, the Svayam mark. When given it
   * REPLACES finalStatus and the next-steps blocks, and is printed just before the last question.
   */
  closing?: (role: AdoptionRole) => readonly string[];
  /** What to do now, for an adopter. */
  adopterNextSteps?: () => readonly string[];
  /**
   * Start the work the next-steps block just described (#203).
   *
   * BOTH ROLES END WITH THREE STEPS TO RETYPE, so both get the offer. An adopter is sent to
   * the starter review project by name; a joiner has no such project — theirs is whichever
   * they are assigned — so they get the picker, which is step 3 of their own instructions.
   *
   * Returns the exit code of that session, or null when there was nothing to open — no
   * starter project, or no workspace resolved. Optional: without it the run ends exactly
   * as it did.
   */
  /**
   * Offer the work flow now (#203). `agent` is the authorized agent a JOINER picked at Q3 —
   * passed so the flow does not re-ask a question the interview already answered.
   */
  reviewNow?: (role: AdoptionRole, agent?: string) => Promise<number | null>;
  /**
   * What to do now, for a joiner. `currency` is what gov found comparing the cloned repository to itself (F15): with
   * it the screen lists only the paths that exist, and leaves out "start working" when work cannot start.
   */
  joinerNextSteps?: (currency?: FrameworkCurrency) => readonly string[];
  /**
   * Compare the governance repository just placed at `home` to this gov — layout and version (F15). Absent: gov
   * assumes it is current, which is how the join behaved before.
   */
  frameworkCurrency?: (home: string) => FrameworkCurrency;
  /** Who the repository's Policy Owner is, and whether that is the signed-in person. */
  policyOwner?: (home: string) => PolicyOwnerFacts;
  /** Open the upgrade pull request for the repository at `home` — `gov upgrade --pr` there. Offered to its Policy Owner only. */
  openUpgradePr?: (home: string) => Promise<number> | number;
  /**
   * THE GOVERNANCE REPOSITORY IS IN PLACE (#391): created on adopt, cloned and registered on join. The caller brings
   * the set-up breadcrumb up to date here — finishing the workspace folders and, with every required step done,
   * sending gov web's one-time set-up code — BEFORE the closing offer, which may hand the terminal to an agent for
   * as long as a session lasts. Never fails the run: whatever it has to say, it says itself.
   */
  setupMilestone?: () => Promise<void>;
  /** register the home and make it active. */
  register(org: string, home: string): { readonly ok: boolean; readonly message?: string };
  /** select an already-registered org. */
  activate(org: string): { readonly ok: boolean; readonly message?: string };
}

/**
 * Run the first-run flow. Returns null when there was nothing to do — the caller then proceeds with the
 * command the user actually typed. Any number is an exit code.
 *
 * Returning `null` rather than `0` matters: "already set up" and "just finished setting up" must not look
 * alike to the caller, or the command the user typed would be swallowed by its own prerequisite.
 */
export async function runFirstRun(io: FirstRunIo): Promise<number | null> {
  const step = nextStep(io.facts);
  switch (step.kind) {
    case "ready":
      return null;

    case "blocked":
      io.print(step.reason);
      return 1;

    case "choose": {
      io.print("Several organizations are registered on this machine and none is active:");
      step.orgs.forEach((o, i) => io.print(`  ${i + 1}) ${o}`));
      const answer = (await io.prompt("Which one? ", "1")).trim();
      const idx = /^\d+$/.test(answer) ? Number(answer) - 1 : step.orgs.indexOf(answer);
      const chosen = step.orgs[idx];
      if (!chosen) { io.print(`'${answer}' is not one of the choices.`); return 1; }
      const r = io.activate(chosen);
      if (!r.ok) { io.print(r.message ?? `could not select '${chosen}'.`); return 1; }
      io.print(`Active org → ${chosen}`);
      return 0;
    }

    case "clone":
      return cloneAndRegister(io);
  }
}

/**
 * The founding/joining flow proper. Split out so the ladder above reads as a ladder.
 *
 * The temp clone is discarded on EVERY failure after it exists, including a failed `place`: a half-placed
 * home is worse than none, because the next run would find something at `gov_home` and believe it.
 */
/**
 * Ask which role the person is here in, explaining as often as they need. Loops
 * rather than failing: an unrecognised answer means the question was not clear
 * enough, which is our problem to fix on the spot, not theirs to be punished for.
 */
async function askRole(io: FirstRunIo): Promise<FirstRunRole | null> {
  phase("first-run", "gov-work:cli:bootstrap");          // the walk's step 4 starts here (spec 04 §5, #276)
  for (let attempt = 0; attempt < 5; attempt++) {
    for (const line of roleQuestion(io.color ?? false)) io.print(line);
    const role = parseRole(await io.prompt("Select (A/B/C): ", ""));
    if (role === "adopter" || role === "joiner") return role;
    for (const line of ROLE_EXPLANATION) io.print(line);
  }
  return null;
}

/**
 * THE STEPS AFTER THE CHOICE (F239, rulings 2026-12-11): listed once the person has chosen to adopt or join, numbered
 * on from step 6, each then run as `Step N — action` with a rule after it.
 */
function printPathSteps(io: FirstRunIo, title: string, steps: readonly string[], first: number, note: string): void {
  const c = io.color ?? false;
  io.print("");
  io.print(paint(title, "head", c));
  steps.forEach((s, i) => io.print(`  ${String(first + i).padStart(2)}. ${s}`));
  io.print(`  ${note}`);
}

/** The ADOPTER path: interview the adopter, then create the repo from their answers. */
async function foundNewOrg(io: FirstRunIo): Promise<number> {
  // ALL QUESTIONS, THEN THE WORK. The repository used to be created between question
  // two and question three, so an adopter answered six questions about an
  // organization whose repository already existed — and Ctrl-C after the third
  // question left a repository behind that `gh` cannot delete. The interview now runs
  // to completion first; until its last answer, quitting costs nothing.
  // F239: the adopter's steps, numbered on from 6. Without the agent question (an older caller) there is one fewer.
  const c = io.color ?? false;
  const withAgents = io.recordsApprovals === true;
  const titles = [
    "Create the governance workspace folder",
    ...(withAgents ? ["Choose which AI agents your organization allows"] : []),
    "Create your governance repository on GitHub",
    "Create your practice project",
  ];
  const nOf = (t: string): string => String(7 + titles.indexOf(t));
  printPathSteps(io, `Adopting \u2014 ${titles.length} more steps`, titles, 7,
    "Nothing is created until the last answer is in \u2014 Ctrl-C before then costs nothing.");
  for (const l of stepHeading("7", titles[0]!, c)) io.print(l);
  let openStep = "7";
  const nextStep = (t: string): void => {
    // Step 7's folder is NAMED here (Q2, the identifier) and made with the repository, after the last answer.
    if (openStep === "7") io.print(`  ${paint("\u2713", "mark", c)} folder name chosen \u2014 it is created in step ${nOf("Create your governance repository on GitHub")}`);
    io.print(stepEnding(openStep));
    openStep = nOf(t);
    for (const l of stepHeading(openStep, t, c)) io.print(l);
  };

  // The probe's verdict has to escape the callback, which can only say stop/continue.
  let divertedTo: number | null = null;
  let result;
  try {
    result = await askOrgInterview({
      prompt: io.prompt.bind(io),
      print: io.print.bind(io),
      derive: io.deriveOrgDefaults ?? ((p) => p as OrgConfigValues),
      myOrgs: io.listMyOrgs?.bind(io),
      selectAgents: withAgents,
      onStep: (at) => nextStep(at === "agents" ? "Choose which AI agents your organization allows" : "Create your governance repository on GitHub"),
      ...(io.terminal ? { terminal: io.terminal } : {}),
      ...(io.orgDisplayName ? { orgDisplayName: io.orgDisplayName.bind(io) } : {}),
      ...(io.checkRepoName ? { checkRepoName: io.checkRepoName.bind(io) } : {}),
      ...(io.color === undefined ? {} : { color: io.color }),
      // LOOK BEFORE ASKING THE REST (#197). Every question after this one exists to
      // create something; if the organization already has a governance repository,
      // none of them has an answer worth collecting, and the refusal would arrive
      // later anyway as an error with the run over. An UNVERIFIED probe says nothing
      // and changes nothing — `preflight` still refuses to create when it cannot see.
      afterOrg: async (org) => {
        const probe = io.probeGovernance?.(org);
        if (!probe?.verified || probe.repos.length === 0) return true;
        divertedTo = await joinInsteadOfAdopting(io, org, probe.repos);
        return false;
      },
    });
  } catch (e) {
    if (e instanceof InterviewRefused) {
      io.print("");
      io.print(`gov: ${e.message}`);
      io.print(e instanceof InterviewStopped ? "Nothing was created." : "Nothing was created. Re-run `gov` when you can answer interactively.");
      return 1;
    }
    throw e;
  }
  if (result === null) {
    // Two ways to get here: the probe diverted us to the joiner path (it owns the exit
    // code), or the adopter pressed Enter at the first question. The second is a clean
    // stop, not a failure — nothing was created, and saying how to come back is the
    // whole content of the message.
    if (divertedTo !== null) return divertedTo;
    io.print("");
    io.print("Nothing created. When you are ready:  gov setup <your-github-org>/<repo-name>");
    return 0;
  }

  const target = `${result.org}/${result.repo}`;
  // The agent policy travels WITH the other answers, because the only place it can be written
  // and still be committed is inside createWorkspace — see the note in main.ts.
  const code = await io.createWorkspace(target, { ...result.answers, ...(result.agents ? { agents: result.agents } : {}) });
  if (code !== 0) return code;

  // WRITE DOWN WHAT Q3 DECIDED (#196).
  //
  // The QUESTION moved into the interview, where every other answer is collected; only the
  // recording is left here, because the file it writes to did not exist until the clone above.
  // Asking after the clone put the one genuine POLICY decision in adoption on the far side of
  // the irreversible step, and left it out of the block that reads every other answer back.
  //
  // The fallback that #196 removed stays removed: an approved list is produced during adoption,
  // so "nobody has decided" still never persists past setup.
  // READ BACK WHAT Q3 DECIDED. The recording happened inside `createWorkspace`, which is the
  // only place that is both after the content seed and before the commit — so if it had failed,
  // it would already have said so loudly on stderr, naming the file and the recovery command.
  // This is the summary, not a second attempt at the write.
  //
  // READ BACK `none` TOO (Policy Owner, 2026-09-28). This was `result.agents?.length`, so the one
  // answer that changes the most about the rest of gov — the organization runs no AI agents — was
  // the one answer never read back. `approvalSummary` says it, and says how to change it.
  if (result.agents) {
    for (const line of approvalSummary(result.agents)) io.print(line);
  }
  io.print(`  ${paint("\u2713", "mark", c)} https://github.com/${target}`);
  io.print(`  ${paint("\u2713", "mark", c)} ${govHomeFor(io.homeDir, (result.answers.orgSlug ?? "").toLowerCase() || result.org)}, active on this machine`);

  // THE FIRST GOVERNED THING, MADE FOR THEM (#186) — and since F136 (Q27 B) made without asking: the practice
  // project "Make the policy ours", with its anchor, task issue and project branch. Nothing here reads the terminal.
  nextStep("Create your practice project");
  for (const line of (await io.createStarterProject?.()) ?? []) io.print(line);
  io.print(stepEnding(openStep));

  // THE REAL END, and the only place the word "final" is true.
  if (io.closing) for (const line of io.closing("adopter")) io.print(line);
  else {
    for (const line of io.finalStatus?.("adopter") ?? []) io.print(line);
    for (const line of io.adopterNextSteps?.() ?? []) io.print(line);
  }
  await io.setupMilestone?.();
  // "…with gov and your agent" is a promise, and for an org that chose `none` it is a promise gov
  // cannot keep. The answer is known right here, so it travels rather than being re-derived.
  return await offerTheReview(io, "adopter", undefined, result.agents?.length === 0);
}

/**
 * The last question, and the one the whole run was for (#203).
 *
 * Adoption ended by printing three steps — run gov, choose Work, pick the review project —
 * at the close of a run that had just spent ten minutes proving it could do exactly that.
 * Every precondition is satisfied by this point: the starter project exists (#186), the
 * workspace resolves, the approved agent is installed. Handing back a recipe was the only
 * part still done by hand.
 *
 * It matters which route is cheapest. The three ways to review are listed in the
 * next-steps block, and only one of them is GOVERNED — changes on a project branch,
 * arriving as a pull request. That was the one costing the most keystrokes.
 *
 * ASKED, NOT ASSUMED. Launching an agent takes over the terminal, and someone who came to
 * install a tool may want to read roles.md first. A keypress makes the governed route the
 * default without making it compulsory.
 */
async function offerTheReview(io: FirstRunIo, role: AdoptionRole, agent?: string, agentsOff = false): Promise<number> {
  if (!io.reviewNow) return 0;
  phase("review-offer", "gov-work:cli:bootstrap", { role });
  // The adopter has one thing to do and gov knows which; the joiner has a list only they can
  // choose from. Same offer, different last word.
  //
  // AND FOR AN ORG THAT RUNS NO AGENTS, a different last word again: the review is still the
  // right next step, and "with gov and your agent" would be the one sentence in adoption that
  // contradicts the answer given two screens earlier.
  const question = role === "adopter"
    ? agentsOff
      ? "  " + paint("Would you like to open your new governance project and review its policies now?", "ask", io.color ?? false) + " [Y/n]: "
      : "  " + paint("Would you like to review your governance policies now, with gov and your agent?", "ask", io.color ?? false) + " [Y/n]: "
    : "  " + paint("Would you like to start work now? gov will list the projects you are assigned to.", "ask", io.color ?? false) + " [Y/n]: ";
  io.print("");
  const yes = (await io.prompt(question, "Y")).trim().toLowerCase();
  if (yes.startsWith("n")) {
    io.print("");
    io.print(role === "adopter"
      ? "  Nothing else to do here. When you are ready:  gov   → 1. Work → the practice project."
      : "  Nothing else to do here. When you are ready:  gov   → 1. Work → your project.");
    return 0;
  }
  const code = await io.reviewNow(role, agent);
  // NULL IS NOT FAILURE. No starter project means the adopter declined it a moment ago, or
  // the token could not create a board — both already reported, neither worth a second
  // complaint at the very end of a successful adoption.
  if (code === null) {
    io.print("");
    io.print("  There is nothing to open yet. When there is:  gov   → 1. Work");
    return 0;
  }
  return code;
}

/**
 * THE JOIN ENDS HERE WHEN THE REPOSITORY IS OLDER THAN gov (F15). Starting work would fail at seed, so it is not
 * offered. Its Policy Owner is offered the one thing that unblocks everyone — the upgrade pull request — and anyone
 * else has already been told who that is. Never an instruction to change the organization's repository directly:
 * the upgrade lands by a pull request like every other change (GOV-FRM-040).
 */
async function offerTheUpgrade(io: FirstRunIo, home: string, owner: PolicyOwnerFacts): Promise<number> {
  if (!owner.isYou || !io.openUpgradePr) return 0;
  io.print("");
  const yes = (await io.prompt(`  ${paint("Open the upgrade pull request now (gov upgrade --pr)?", "ask", io.color ?? false)} [Y/n]: `, "Y")).trim().toLowerCase();
  if (yes.startsWith("n")) {
    io.print("");
    io.print(`  Nothing opened. When you are ready:  cd ${home} && gov upgrade --pr`);
    return 0;
  }
  return await io.openUpgradePr(home);
}

/**
 * The pivot: an ADOPTER answer for an organization that already has a governance repo (#197).
 *
 * Everything needed to join is already known — gov found the repository itself — so this asks for
 * consent, not for information. Declining stops cleanly; it does not fall through to a create that
 * `preflight` would refuse anyway.
 */
async function joinInsteadOfAdopting(io: FirstRunIo, org: string, repos: readonly string[]): Promise<number> {
  for (const line of alreadyGovernedNotice(org, repos, io.color ?? false)) io.print(line);

  // MORE THAN ONE is a real state — an org that forked its policy before gov could stop it — and the
  // person in front of us cannot be assumed to know which is theirs. Ask; do not pick the first.
  let chosen = repos[0]!;
  if (repos.length > 1) {
    const answer = (await io.prompt("  Which one governs your work? (number, or Enter to stop): ", "")).trim();
    const pick = /^\d+$/.test(answer) ? repos[Number(answer) - 1] : undefined;
    if (!pick) {
      io.print("");
      io.print("  Nothing changed. Ask your governance administrator which repository governs your");
      io.print("  work, then re-run `gov` and choose B.");
      return answer === "" ? 0 : 1;
    }
    chosen = pick;
  }

  const consent = (await io.prompt(`  ${paint(`Join ${chosen} now?`, "ask", io.color ?? false)} [Y/n]: `, "Y")).trim().toLowerCase();
  if (consent.startsWith("n")) {
    io.print("");
    io.print("  Nothing created, and nothing changed on this machine.");
    io.print("  When you want to join:  gov      → choose B");
    io.print(`  If ${chosen} is not the right repository, ask your governance administrator.`);
    return 0;
  }

  io.print("");
  return joinExisting(io, { url: cloneUrlFor(chosen), nameWithOwner: chosen });
}

async function cloneAndRegister(io: FirstRunIo): Promise<number> {
  const role = await askRole(io);
  if (role === null) {
    io.print("");
    io.print("Stopping here rather than guessing. Re-run `gov` when you know which applies.");
    return 1;
  }
  if (role === "adopter") return foundNewOrg(io);

  // JOINER. The clone URL used to be the question here — plumbing, asked of the person least
  // likely to know it, with "ask your governance administrator" as the fallback plan. gov can
  // find it: GitHub knows which organizations this account belongs to, and #197's probe knows
  // which repository inside one is the governance repo. Two answers, usually a number each.
  // F239: one step after the choice — the workspace folder, a copy of the organization's governance repository.
  printPathSteps(io, "Joining \u2014 1 more step", ["Create the governance workspace folder \u2014 a copy of your organization's"], 7,
    "Nothing is cloned until both answers are in.");
  for (const l of stepHeading("7", "Create the governance workspace folder", io.color ?? false)) io.print(l);

  let picked;
  try {
    picked = await askJoinInterview({
      prompt: io.prompt.bind(io),
      print: io.print.bind(io),
      myOrgs: io.listMyOrgs?.bind(io),
      approvedAgentsIn: io.approvedAgentsIn?.bind(io),
      // null, not [], when the probe cannot run: "gov does not know" and "there are none" lead
      // a joiner to opposite places, and the second one ends in a forked policy.
      governanceReposIn: io.probeGovernance
        ? (org) => { const p = io.probeGovernance?.(org); return p?.verified ? p.repos : null; }
        : undefined,
    });
  } catch (e) {
    if (e instanceof JoinRefused) {
      io.print("");
      io.print(`gov: ${e.message}`);
      io.print("Nothing was cloned. Re-run `gov` when you can answer interactively.");
      return 1;
    }
    throw e;
  }
  if (picked === null) {
    io.print("");
    io.print("Nothing registered. Re-run `gov` when you know which organization to join.");
    return 0;
  }
  return joinExisting(io, { ...cloneTargetFor(picked), ...(picked.agent ? { agent: picked.agent } : {}) });
}

/**
 * Clone a governance repo, place it at `~/.gov/<slug>/gov_repo`, register it, activate it.
 *
 * Split out of `cloneAndRegister` (#197) because it is the destination of TWO routes now: the JOINER
 * who typed a URL, and the ADOPTER who turned out to be a joiner. Extracting it is what let the pivot
 * be a pivot — the alternative was printing a shell command that put the repo somewhere gov does not
 * look, which is exactly the instruction the old refusal gave.
 *
 * The staging dir is discarded on EVERY failure after it exists, including a failed `place`: a
 * half-placed home is worse than none, because the next run would find something at `gov_home` and
 * believe it.
 */
async function joinExisting(io: FirstRunIo, src: CloneSource): Promise<number> {
  const tmp = io.tempDir();
  const repoName = repoNameFromUrl(src.url) ?? "gov_repo";
  const staged = path.join(tmp, repoName);
  try {
    // A joiner makes nothing in their organization — said here, where the clone happens.
    io.print(`  \u2192 cloning ${src.url} \u2014 nothing is created in your organization`);
    // `gh repo clone` for a repo gov FOUND: it knows the protocol and carries the token, so a private
    // governance repo — which every governance repo is — clones on a machine that has only run
    // `gh auth login`. A URL the user typed is theirs, and goes through git untouched.
    if (src.nameWithOwner && io.cloneRepo) io.cloneRepo(src.nameWithOwner, staged);
    else io.clone(src.url, staged);
  } catch (e) {
    io.discard(tmp);
    io.print(`clone failed: ${(e as Error)?.message ?? String(e)}`);
    return 1;
  }

  try {
    // JOINING vs FOUNDING — the single question that decides the rest, and the only thing that
    // decides which role this run ends in. Derived, never assumed: a repo with no org-config.yaml is
    // being founded by whoever is standing here, whatever they answered upstream.
    let identity = io.readIdentity(staged);
    const founding = identity === null;
    if (identity === null) {
      io.print("This repo has no org-config.yaml yet — setting up a NEW organization.");
      identity = await io.found(staged);
      if (identity === null) return 1;   // `finally` discards the staging dir
    } else {
      io.print(`Joining ${identity.org}.`);
    }

    const home = govHomeFor(io.homeDir, identity.orgSlug);
    if (io.exists(home)) {
      io.print(`${home} already exists — register it instead:  gov org add ${identity.org} --home ${home}`);
      return 1;
    }
    io.place(staged, home);

    const r = io.register(identity.org, home);
    if (!r.ok) { io.print(r.message ?? `could not register ${identity.org}.`); return 1; }
    io.print(`  ${paint("\u2713", "mark", io.color ?? false)} ${home}, active on this machine`);
    io.print(stepEnding("7"));
    await io.setupMilestone?.();
    // A joiner needs the opposite of an adopter's instructions: not "settle this",
    // but "this is already settled, and here is where to read it". Which of the two
    // gets printed follows what actually happened above, not what was answered at
    // the role question — someone who cloned an unconfigured repo just founded an
    // organization, and was being sent to read policies nobody had written (#197).
    if (!io.closing) for (const line of io.finalStatus?.(founding ? "adopter" : "joiner") ?? []) io.print(line);
    // COMPARE BEFORE OFFERING (F15). A joiner's repository may be on an older framework than this gov; then half the
    // reading list is not there and starting work fails at seed. Only a JOIN is compared — a founding run just
    // seeded the repository from this gov's own content.
    const currency = founding ? undefined : io.frameworkCurrency?.(home);
    const after = io.closing ? io.closing(founding ? "adopter" : "joiner")
      : founding ? io.adopterNextSteps?.() : io.joinerNextSteps?.(currency);
    if (currency?.older) {
      const owner = io.policyOwner?.(home) ?? { handle: null, isYou: false };
      for (const line of olderFrameworkLines(currency, owner, `${identity.org}`)) io.print(line);
      for (const line of after ?? []) io.print(line);
      if (!currency.canStartWork) return await offerTheUpgrade(io, home, owner);
    } else {
      for (const line of after ?? []) io.print(line);
    }
    // ONE CLOSING BLOCK, NOT FOUR (PRJ-121 #12). A walk ended a join with "Final status", "Install complete",
    // "Active org → …" and a "Thank you … final configuration" block — the last two repeating the two paths the
    // first two had just given. The checklist shows the org activated (9a); the next-steps block names the
    // workspace, where it was cloned from, and where projects go. Nothing else needs saying twice.
    // The joiner's next steps are the same three lines to retype — run gov, choose Work, pick
    // your project — and this path is where an ADOPTER lands too once #197 finds their org is
    // already governed. Ending it with a recipe was the gap the offer exists to close.
    return await offerTheReview(io, founding ? "adopter" : "joiner", src.agent);
  } catch (e) {
    io.print(`${(e as Error)?.message ?? String(e)}`);
    return 1;
  } finally {
    io.discard(tmp);   // the staging dir is never the home; placing MOVED the repo out of it.
  }
}

/** `<github_org>/<repo>` as GitHub spells it — the only shape `gov setup --join` accepts. */
const NAME_WITH_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/**
 * `gov setup --join <github_org>/<repo>` — THE JOINER'S MACHINE PATH (PRJ-121 intent 05, Item 4, ruling Q5).
 *
 * The header above accepted that "a fresh CI runner cannot onboard itself" and said the fix, if it ever bit, was one
 * flag. It bit: the live joiner journey runs as a second identity on a runner with no terminal, and ruling Q5 says it
 * drives gov through flags, never a pty. So this is that flag — the SAME clone → place → register → activate as the
 * interactive B path ({@link joinExisting}), with the two things a terminal was needed for taken out:
 *
 *  - nothing is asked. A question reached here is a defect (Q5), so it fails loudly instead of hanging;
 *  - nothing is offered: no "start work now?", no upgrade pull request. A script asks for those by name.
 *
 * A repository with no `org-config.yaml` is REFUSED, never founded: a joiner makes nothing, and creating an
 * organization must never be inferred from a flag meant for joining one.
 */
export async function joinNamed(io: FirstRunIo, nameWithOwner: string): Promise<number> {
  if (!NAME_WITH_OWNER.test(nameWithOwner)) {
    io.print(`gov setup --join: '${nameWithOwner}' is not <github_org>/<repo> — e.g. gov setup --join acme/acme-gov`);
    return 2;
  }
  const quiet: FirstRunIo = {
    ...io,
    prompt: (question) => Promise.reject(new JoinRefused(`gov setup --join never asks, and it reached a question: ${question.trim()}`)),
    found: () => {
      io.print(`${nameWithOwner} has no org-config.yaml — it is not a governed organization's repository, so there is nothing to join.`);
      io.print("  Nothing was registered. Its Policy Owner sets it up first:  gov setup " + nameWithOwner);
      return Promise.resolve(null);
    },
    reviewNow: undefined,
    openUpgradePr: undefined,
  };
  return joinExisting(quiet, { url: cloneUrlFor(nameWithOwner), nameWithOwner });
}
