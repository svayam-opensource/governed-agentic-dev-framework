// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * ONE SPEC PER COMMAND — the source the help, the docs and (in time) the parser all read.
 *
 * Decided with the Policy Owner (2026-09-22) after a walk found help in three hand-kept tables that the
 * argument parsers never read: 13 of ~25 commands had a description, 6 had a usage line, none had an example,
 * and `gov merge -h` ran a merge. The tables could not be trusted to match what a command accepted, because
 * nothing made them.
 *
 * THE PAGE, in this order, every time:
 *
 *   gov task — start a task: a sub-branch for one or more issues, in every repo of the project
 *   USAGE · WHERE · ARGUMENTS · FLAGS · EXAMPLES · CHANGES · EXIT · SEE ALSO
 *
 * Two of those are uncommon, and both earn their place here:
 *   CHANGES — what the command creates, pushes or assigns. docker and gh do not need it; gov's commands act on
 *             branches, boards and people, and a governed reader must know before typing.
 *   EXIT    — gh keeps exit codes in one topic because its are uniform. gov's differ per command, and AGENTS
 *             branch on them: the protocol has an agent run `task`, `merge`, `seed`.
 *
 * AUDIENCE groups the overview (Policy Owner's decision, 2026-09-23): `you` · `agent` · `maintainer`, declared
 * here and reviewed, never detected at run time — the groups describe intent, and anyone may run anything.
 */

export type Audience = "you" | "agent" | "maintainer";

export interface CommandSpec {
  readonly name: string;
  readonly audience: Audience;
  /** One line, as the overview prints it. Lower case, no full stop. */
  readonly summary: string;
  /** `<board-url> [--assignee <login>]` — arguments only; gov's own name is added. */
  readonly usage: string;
  /** Where it can run: PROJECT (inside a project), GOVERNED (the org home), anywhere. */
  readonly where?: string;
  readonly args?: readonly { readonly name: string; readonly what: string }[];
  readonly flags?: readonly { readonly name: string; readonly what: string }[];
  /** Two or three. The first should be the one most people type. */
  readonly examples: readonly string[];
  /** What it creates, pushes, assigns or deletes — the line no other CLI carries. */
  readonly changes?: string;
  /** Exit codes that mean something beyond "it worked" / "it did not". */
  readonly exit?: readonly { readonly code: number; readonly means: string }[];
  readonly seeAlso?: readonly string[];
}

const EXIT_USUAL = [
  { code: 0, means: "done" },
  { code: 1, means: "failed — nothing half-applied that gov could undo" },
  { code: 2, means: "usage: a missing or wrong argument" },
] as const;

/**
 * EVERY COMMAND gov HAS. A command missing from here has no help, which a test refuses — the drift that made
 * this work necessary cannot start again silently.
 */
export const COMMAND_SPECS: readonly CommandSpec[] = [
  // ── you ────────────────────────────────────────────────────────────────────────────────────────────────
  {
    name: "work", audience: "you",
    summary: "start or continue a project, and open your agent in it — or start straight from issues",
    usage: "[<project-id> | <issue-ref>[,<issue-ref>…] | --issues <query> | --parent <issue-ref> | --pick] [--project <pattern>] [--agent <id>] [--seed] [--name <name>] [--yes] [--print-prompt] [--no-launch]",
    where: "anywhere. Inside a project, it continues THAT project",
    args: [
      { name: "<project-id>", what: "a project to open, e.g. PRJ-43-billing. Without one, gov asks" },
      { name: "<issue-ref>", what: "start from issues: a URL, owner/repo#n or repo#n, comma-separated. If one open project holds them all, gov starts a task there; otherwise it creates a project for them, after you confirm — moving any of them off the project boards they were on" },
    ],
    flags: [
      { name: "--project <pattern>", what: "match a project by a regular expression instead of picking from a list" },
      { name: "--agent <id>", what: "the agent to launch, without asking (`gov agent list` shows what your org approves). Without it, gov lists every approved agent — installed or not — when your org approves more than one, and Enter takes the one you used last time on the project, else the org default" },
      { name: "--seed", what: "allow STARTING a project nobody has started yet — org-visible, so never implied" },
      { name: "--issues <query>", what: "start from the open issues a query finds, written in your work tracker's own search language (on GitHub: `label:bug milestone:\"v3\"` — a milestone is named this way). Scoped to your organization unless the query names a repo or org. gov lists what it found and asks before starting; at most 30 issues" },
      { name: "--parent <issue-ref>", what: "start from an issue's open sub-issues (a Jira epic's issues, on Jira). The project is named after the parent; closed sub-issues are left out and counted" },
      { name: "--pick", what: "choose from your open assigned issues, most recently updated first: type numbers, ranges (1,3-5) or all. Needs a terminal" },
      { name: "--name <name>", what: "with issues: the new project's name (default: from the first issue, e.g. api-12-fix-login, or from the parent with --parent)" },
      { name: "--yes", what: "with issues: answer gov's questions yes — create the project, or start on the issues a query or parent found — for scripts; without a terminal those need it" },
      { name: "--print-prompt", what: "print the session-start prompt and stop: changes nothing, launches nothing" },
      { name: "--no-launch", what: "set the project up on this machine (start or join it, as without the flag) and stop at \"ready\": no agent, editor or shell is started. For scripts and CI" },
    ],
    examples: ["gov work", "gov work --project=billing", "gov work --project=PRJ-43-billing --agent=claude --print-prompt", "gov work api#12,api#13", "gov work https://github.com/acme/api/issues/12 --name login-fixes --yes", "gov work --issues 'repo:acme/api label:bug milestone:\"v3\"'", "gov work --parent api#50", "gov work --pick"],
    changes: "clones the project's repos if they are not here, puts each on the project branch, writes the agent harness and the governance snapshot into the project folder, and launches your agent. When your organization approves more than one agent it first lists them all — choosing one that is not installed offers to install it — and Enter takes the agent you used last time on this project, else the organization's default (always the org default for a project you are starting from scratch, or when last time's agent is no longer approved or installed). With exactly one approved and installed, gov opens it and says so in one line. gov remembers your choice per project, on this machine only. `gov preferences set work.agent.ask never` opens the default without asking; with no terminal gov never asks, and says which agent it used. An agent stopped by its account (a trial ended, a quota used up, a rejected key) is named as such, and the list comes back without it",
    exit: [...EXIT_USUAL, { code: 1, means: "you have no write access to the project's board (with issues: to a board they are on — its owners are named); or no open issues were found" }, { code: 2, means: "with issues: more than 30 found (narrow the query), or a question that needs --yes without a terminal" }],
    seeAlso: ["seed", "join", "task", "project", "agent", "preferences"],
  },
  {
    name: "org", audience: "you",
    summary: "the governance workspaces on this machine, and which one is active",
    usage: "<add|use|list|remove> [<github_org>] [--home <path>]",
    args: [{ name: "<github_org>", what: "the organization, as GitHub spells it" }],
    flags: [{ name: "--home <path>", what: "where that org's governance repo is cloned (for `add`)" }],
    examples: ["gov org list", "gov org use acme", "gov org add acme --home ~/.gov/acme/gov_repo"],
    changes: "writes the machine's registry (~/.gov/workspaces and ~/.gov/active). Touches no repository",
    exit: EXIT_USUAL,
    seeAlso: ["setup", "doctor"],
  },
  {
    name: "doctor", audience: "you",
    summary: "check this machine: git, gh, the workspace, the active org, versions, and the set-up trail",
    usage: "[--fix] [--gov-home <path>]",
    where: "anywhere — it is the command for a machine that is not set up yet",
    flags: [
      { name: "--fix", what: "offer to install or configure what is missing, one step at a time, asking first" },
      { name: "--gov-home <path>", what: "check a workspace other than the active one" },
    ],
    examples: ["gov doctor", "gov doctor --fix"],
    changes: "nothing in any repository. The `set-up` row shows each set-up step done or pending, and whether a set-up signal for gov web is waiting, from ~/.gov/setup-state.json (kept up to date by every gov run; a set-up code is never shown). With `--fix`, and your agreement to a step, it installs tools or writes git config",
    exit: [{ code: 0, means: "ready, or ready once you follow the notes" }, { code: 1, means: "something is missing that gov cannot work without" }],
    seeAlso: ["setup", "org", "upgrade"],
  },
  {
    name: "context", audience: "you",
    summary: "where gov is standing: the context, governance repo, org-config, and any warning",
    usage: "",
    where: "anywhere — it is how you check, including when nothing is set up",
    examples: ["gov context"],
    changes: "nothing; it asks nothing. It prints the three context lines (context and user, governance repo and branch, org-config and which services it configures), any warning or standing notice such as an unconfigured Vault, and whether this context is confirmed. Other commands no longer print these lines every time: only when the context changed and they ask `Proceed? (y/N)`, or when something is wrong",
    exit: [{ code: 0, means: "printed" }],
    seeAlso: ["doctor", "org"],
  },
  {
    name: "setup", audience: "you",
    summary: "set this machine up for an organization — the first `gov` run does this for you",
    usage: "[<github_org>/<repo>] [--join <github_org>/<repo>] [--non-interactive] [--path <dir>] [--ref <commit|tag|branch>] [--from <dir>]",
    args: [{ name: "<github_org>/<repo>", what: "create a NEW governance repo for that org. Without it, configure the workspace you are in" }],
    flags: [
      { name: "--join <github_org>/<repo>", what: "JOIN that organization's existing governance repo without a terminal: clone it to ~/.gov/<slug>/gov_repo, register it and make it active. Asks nothing, offers nothing, never creates — a repo with no org-config.yaml is refused. For scripts and CI" },
      { name: "--non-interactive", what: "never create anything and never ask; for CI" },
      { name: "--path <dir>", what: "where to put the clone" },
      { name: "--ref <commit|tag|branch>", what: "seed the framework content at this ref of the template instead of the content this gov carries. Content that is not this gov's build is refused" },
      { name: "--from <dir>", what: "seed the framework content from a local directory instead of the content this gov carries. Checked the same way" },
    ],
    examples: ["gov setup", "gov setup acme/acme-gov", "gov setup --join acme/acme-gov"],
    changes: "with an argument: creates the org's governance repository on GitHub, clones it, seeds the framework content this gov carries, registers and activates it; before its first push it fetches, and if the remote moved meanwhile it stops with the pull hint and never force-pushes. Without one: configures the workspace you are standing in, regenerates CODEOWNERS from the owners it wrote, and — on the default branch — offers to put only what it changed on a `gov-setup-<date>` branch and open the pull request (GOV-FRM-040); with --non-interactive, or declined, it commits nothing and prints those commands. On another branch it commits nothing and says where the changes are",
    exit: EXIT_USUAL,
    seeAlso: ["org", "doctor"],
  },
  {
    name: "self-update", audience: "you",
    summary: "install a newer gov, in the same place this one was installed",
    usage: "[<version>] [--next | --latest] [--dry-run] [--yes] [--registry <url>]",
    args: [{ name: "<version>", what: "the version to install (x.y.z, or x.y.z-next.n). Without it: the newest on this gov's own line — `next` for a pre-release gov, `latest` for a release" }],
    flags: [
      { name: "--next", what: "follow the pre-release line (dist-tag `next`)" },
      { name: "--latest", what: "follow the release line (dist-tag `latest`)" },
      { name: "--dry-run", what: "show what would be installed and the exact command; install nothing" },
      { name: "--yes", what: "install without asking (scripts; upgrade.sh)" },
      { name: "--registry <url>", what: "the npm registry to install from (default: npm's own; `GOV_REGISTRY` also sets it)" },
    ],
    examples: ["gov self-update", "gov self-update --dry-run", "gov self-update 2.0.0", "gov self-update --next --yes"],
    changes: "installs the gov package with the npm beside the Node this gov runs on — where install.sh, install.ps1 or `npm install -g` put it; nothing else on the machine. It asks first unless --yes. The Windows installer (MSI) is not replaced: gov names `winget upgrade Svayam.Gov` instead. Afterwards it names the next step: `gov upgrade --pr` in the organization's governance repository",
    exit: [{ code: 0, means: "up to date, installed, or a dry run" }, { code: 1, means: "nothing installed: no version found, npm failed, or no terminal to ask in without --yes" }],
    seeAlso: ["upgrade", "doctor"],
  },
  {
    name: "upgrade", audience: "you",
    summary: "bring this org's framework content to the content this gov carries (newer content: install a newer gov)",
    usage: "[--apply] [--pr] [--ref <commit|tag|branch>] [--from <dir>] [--gov-package <spec>]",
    where: "GOVERNED — the org's workspace",
    flags: [
      { name: "--apply", what: "make the changes. Without it, gov only says what it would do" },
      { name: "--pr", what: "put the changes in a pull request instead of the working tree" },
      { name: "--ref <commit|tag|branch>", what: "fetch the content at this ref of the template instead of the content this gov carries. Content that is not this gov's build is refused" },
      { name: "--from <dir>", what: "take the content from a local directory instead of the content this gov carries. Checked the same way" },
      { name: "--gov-package <spec>", what: "what a re-rendered `gov-checks.yml` installs. Default: this gov, pinned (`@svayam-opensource/gov@<this version>`)" },
    ],
    examples: ["gov upgrade", "gov upgrade --pr", "gov upgrade --apply"],
    changes: "with `--apply`: rewrites framework-owned files, leaves the org's own alone (org-config.yaml and policies/governance.yaml included), runs each recorded one-time migration — the org-config split among them — and removes what the new layout retires. A starter for new orgs (a `seed-new` file) is never created or changed by an upgrade; the dry run lists a missing one as \"starter for new orgs\". It also refreshes the governance repo's installed `.github/workflows/approver-check.yml` when the framework's template changed, and `.github/workflows/gov-checks.yml` when what `gov check install` renders changed — pinned to this gov, and on the organization's runner (`ci.runs_on`) — but never a copy edited by hand: that one is left and listed as a conflict. While `ci.runs_on` is set, `gov-validate.yml` asks for it: written in when the upgrade creates the file, and in the organization's existing copy only its `runs-on:` lines are changed, each named. With `--pr`: the same, on a branch, as a pull request",
    exit: EXIT_USUAL,
    seeAlso: ["doctor", "validate"],
  },
  {
    name: "preferences", audience: "you",
    summary: "your settings for gov: the agent it launches, the picker, colour, how long logs are kept",
    usage: "[list] | set <key> <value> | reset <key> | path",
    args: [{ name: "<key>", what: "a setting, e.g. work.picker.pageSize. `gov preferences` lists them all" }],
    examples: ["gov preferences", "gov preferences set work.picker.pageSize 25", "gov preferences set work.agent.ask never", "gov preferences reset work.agent.ask"],
    changes: "writes your own preferences file. Affects nobody else, and never overrides what your organization requires",
    exit: EXIT_USUAL,
    seeAlso: ["work", "log"],
  },
  {
    name: "log", audience: "you",
    summary: "what gov did — one log per run, on this machine",
    usage: "[<run-id>] [--last] [--project <name>] [--limit <n>]",
    args: [{ name: "<run-id>", what: "the four characters a failure printed, e.g. 7f3a" }],
    flags: [
      { name: "--last", what: "the newest run: its folder, then its lines" },
      { name: "--project <name>", what: "only runs about that project" },
      { name: "--limit <n>", what: "how many to list (default 20)" },
    ],
    examples: ["gov log", "gov log --last", "gov log 7f3a"],
    changes: "nothing — it reads what earlier runs recorded",
    exit: [{ code: 0, means: "listed, or printed" }, { code: 1, means: "no organization on this machine yet" }],
    seeAlso: ["doctor", "preferences"],
  },
  {
    name: "agent", audience: "you",
    summary: "which AI agents your org approves, what is installed, and how to add one",
    usage: "[list | install <id> | approve <id>]",
    args: [{ name: "<id>", what: "an agent from the catalog, e.g. claude, ibm-bob, openai-codex" }],
    examples: ["gov agent list", "gov agent install ibm-bob", "gov agent approve claude"],
    changes: "`install` installs the vendor's tool on this machine (it shows the vendor's URL first and asks). `approve` opens a pull request against your org's agent policy — it does not decide it",
    exit: EXIT_USUAL,
    seeAlso: ["work", "preferences"],
  },

  {
    name: "ide", audience: "you",
    summary: "the JSON answers an IDE plugin reads: status, projects, open a project, agents",
    usage: "status | projects [--check-access] | open <project-id> [--seed] [--agent <id>] | agents",
    where: "anywhere. Every call prints exactly one JSON object on stdout and never asks a question",
    args: [
      { name: "status", what: "gov's version, who you are signed in as, your organization, and each missing setup step with the command that fixes it" },
      { name: "projects", what: "the open projects on your organization's boards: started or not, cloned on this machine or not, and your access" },
      { name: "open <project-id>", what: "set the project up here exactly as `gov work --project <id> --no-launch` does, and answer with its folder, the agent to open and the session-start prompt" },
      { name: "agents", what: "the agents your organization approves, each with the ways it can run — its CLI, its editor, its IDE extension id" },
    ],
    flags: [
      { name: "--check-access", what: "projects: also ask GitHub whether you can write each board you are not assigned to — one call per board, so it is slower" },
      { name: "--seed", what: "open: allow STARTING a project nobody has started yet. It is visible to your whole organization, so a plugin passes it only after you agree" },
      { name: "--agent <id>", what: "open: the agent you will open. Without it, gov answers with the one you used last time on the project, else your organization's default" },
    ],
    examples: ["gov ide status", "gov ide projects", "gov ide open PRJ-43-billing --agent claude-code", "gov ide agents"],
    changes: "`gov help ide-plugins` describes the JSON each call answers with. `status`, `projects` and `agents` change nothing. `open` clones the project's repos if they are not here, puts each on the project branch and writes the agent harness and the governance snapshot into the project folder; with `--seed` on a project nobody has started, it also starts it (branches in every repo, an anchor issue, and you assigned). It never starts an agent, an editor or a shell — the IDE does that",
    exit: [...EXIT_USUAL, { code: 1, means: "open: the project is not started and --seed was not given (the JSON error's code is needs-seed)" }],
    seeAlso: ["work", "agent", "doctor"],
  },

  // ── your agent runs these (you can too) ────────────────────────────────────────────────────────────────
  {
    name: "seed", audience: "agent",
    summary: "start a project from a GitHub Project board",
    usage: "<board-url> [--assignee <login>] [--clean [--consent]]",
    args: [{ name: "<board-url>", what: "the board this project is run from" }],
    flags: [
      { name: "--assignee <login>", what: "who the anchor issue is assigned to (default: you)" },
      { name: "--clean", what: "remove a half-finished earlier attempt first; needs --consent" },
    ],
    examples: ["gov seed https://github.com/orgs/acme/projects/43"],
    changes: "fetches the governance repo's default branch first and cuts the project branch from what the remote holds now — your local default branch is not moved; creates the project branch in the workspace and in every linked repo, pushes them, creates the anchor issue on the board and assigns it, and scaffolds projects/<id>/ with its knowledge files. A failure rolls back and ends with what it created, what it rolled back and what it left behind",
    exit: [...EXIT_USUAL, { code: 1, means: "a half-finished attempt is in the way — `--clean --consent` clears it; or the default branch could not be fetched, and nothing was created" }],
    seeAlso: ["work", "join", "close"],
  },
  {
    name: "join", audience: "agent",
    summary: "join a project someone else started, on this machine",
    usage: "<board-url | project-id>",
    examples: ["gov join https://github.com/orgs/acme/projects/43", "gov join PRJ-43-billing"],
    changes: "clones the project's repos under the work root and checks each out on the project branch. Creates nothing on GitHub",
    exit: EXIT_USUAL,
    seeAlso: ["work", "seed"],
  },
  {
    name: "intent", audience: "agent",
    summary: "draft an intent from board issues, with the owner-interview questions, for review",
    usage: "<issue-url>… [--slug <s>]",
    where: "PROJECT — inside the project the issues belong to; needs an adopted lifecycle (policies/active/ai-sdlc-lifecycle.md)",
    args: [{ name: "<issue-url>", what: "an open issue on this project's board. Several (space- or comma-separated) make one intent" }],
    flags: [{ name: "--slug <s>", what: "the intent folder's name after its number (default: from the first issue's title)" }],
    examples: [
      "gov intent https://github.com/acme/app/issues/42",
      "gov intent https://github.com/acme/app/issues/42 https://github.com/acme/app/issues/43 --slug paging",
    ],
    changes: "creates the intent tracking issue (assigned to you, on the board, labelled gov-intent:<NN>) and labels the issues gov-intent:<NN>; writes projects/<PRJ>/intents/<NN-slug>/intent.md (Status DRAFT, the interview questions the issues leave open) on <project-branch>.INTENT-<NN>-intent, commits and pushes it, and opens a change request to the project branch that traces to the tracking issue. With no adopted lifecycle it says so and changes nothing",
    exit: [...EXIT_USUAL, { code: 1, means: "no lifecycle adopted, an issue is closed, or you are not authorized on the board — nothing was created; or a later step failed, and the output says what exists" }],
    seeAlso: ["issue", "task"],
  },
  {
    name: "autorun", audience: "agent",
    summary: "advance every lifecycle item whose gate a person passed by one step, then stop and say who each waits on",
    usage: "[--intent <NN>|--all] [--dry-run] [--agent <id>] [--max-minutes <n>] [--serial|--parallel <k>]",
    where: "PROJECT — on the project branch (BRNCH-<n>-…), with a clean checkout; needs an adopted lifecycle (policies/active/ai-sdlc-lifecycle.md)",
    flags: [
      { name: "--intent <NN>", what: "only this intent (default: every intent, and the board issues in none)" },
      { name: "--all", what: "every item — the default, said out loud" },
      { name: "--dry-run", what: "say what each item would do next; change nothing" },
      { name: "--agent <id>", what: "the agent that drafts: one your organization approved that gov has seen run headless (default: the org's default, else the first approved one that can)" },
      { name: "--max-minutes <n>", what: "the per-item time budget, at most the organization's (autorun.item_minutes in policies/governance.yaml, default 30)" },
      { name: "--serial", what: "one item at a time — the default" },
      { name: "--parallel <k>", what: "not yet: anything above 1 is refused, saying why" },
    ],
    examples: [
      "gov autorun --dry-run",
      "gov autorun",
      "gov autorun --intent 03 --agent claude-code --max-minutes 20",
    ],
    changes: "for each item whose gate a person passed: drafts an intent from a board issue (as gov intent does), or runs a headless agent that drafts spec.md, plan.md or build.md on a sub-branch, commits it (Gov-Autorun:, Gov-Agent: trailers), pushes it and opens a change request to the project branch; marks a plan STALE by change request; after the plan's approval creates its task issues, assigned to the approver. Commits the run record (projects/<PRJ>/autorun/<yyyy-mm-dd-hhmm>.md + a line in the project's knowledge/decisions.md) on the project branch and pushes it. Never merges, closes or sends anything",
    exit: [
      ...EXIT_USUAL,
      { code: 1, means: "an item failed (the others ran), the run record could not be committed, another run holds the lock, or you are not authorized" },
      { code: 2, means: "a C01 event halted the run — nothing was committed for that item; or a usage error" },
    ],
    seeAlso: ["intent", "task", "issue"],
  },
  {
    name: "task", audience: "agent",
    summary: "start a task: a sub-branch for one or more issues, in every repo of the project",
    usage: "<issue-url>[,<issue-url>…]",
    where: "PROJECT — inside the project the issues belong to",
    args: [{ name: "<issue-url>", what: "a GitHub issue on this project's board. Several, comma-separated, share one branch" }],
    examples: [
      "gov task https://github.com/acme/app/issues/42",
      "gov task https://github.com/acme/app/issues/42,https://github.com/acme/app/issues/43",
    ],
    changes: "creates <project-branch>.ISSUE-<n> in the workspace and each code repo and pushes it; assigns the issues to you and sets each one's board Status to In progress. It prints `board: #<n> Status → In progress`, or `board: Status not set — <why> (#<n>: <detail>)` where <why> is no-field, no-option, not-on-board, denied or unreachable; a board that cannot be updated never fails the task",
    exit: [...EXIT_USUAL, { code: 1, means: "the issue is closed, or you are not authorized on the board — nothing was created" }],
    seeAlso: ["merge", "work"],
  },
  {
    name: "merge", audience: "agent",
    summary: "land a task sub-branch back on the project branch",
    usage: "<issue-url | task-branch>",
    where: "PROJECT",
    examples: ["gov merge https://github.com/acme/app/issues/42", "gov merge BRNCH-43-billing.ISSUE-42"],
    changes: "merges the sub-branch into the project branch in every repo that has it, pushes, deletes the sub-branch, closes the issue and sets its board Status to Done. It prints `board: #<n> Status → Done`, or `board: Status not set — <why> (#<n>: <detail>)`; a board that cannot be updated never fails the merge. Refuses first, changing nothing, if any repo holds uncommitted changes, and names up to five of the files; the agent instruction files gov itself writes into each clone never count. In a project `gov work` created for issues (its anchor carries the `from-issues` label), when the last of them is closed gov offers to close the project — `Close the project now? [Y/n]`, then `gov close` with its own checks. Without a terminal it only says so; it never closes unasked.",
    exit: [...EXIT_USUAL, { code: 1, means: "the test-merge gate failed, or a repo refused the push — nothing was landed" }],
    seeAlso: ["task", "close"],
  },
  {
    name: "sync", audience: "agent",
    summary: "bring the project branch up to date with its base",
    usage: "", where: "PROJECT",
    examples: ["gov sync"],
    changes: "fast-forwards or merges the base branch into the project branch in each repo, and pushes. Refuses first, changing nothing, if any repo holds uncommitted changes, and names up to five of the files; the agent instruction files gov itself writes into each clone never count.",
    exit: EXIT_USUAL, seeAlso: ["work", "merge"],
  },
  {
    name: "add-repo", audience: "agent",
    summary: "add a code repository to the current project",
    usage: "<repo-url> [--base-branch <branch>]",
    where: "PROJECT",
    flags: [{ name: "--base-branch <branch>", what: "the branch the project branch is cut from (default: the org's)" }],
    examples: ["gov add-repo https://github.com/acme/api"],
    changes: "clones the repo under the project, creates and pushes the project branch in it, and links it to the board",
    exit: EXIT_USUAL, seeAlso: ["seed", "join"],
  },
  {
    name: "close", audience: "agent",
    summary: "close a finished project",
    usage: "", where: "PROJECT",
    examples: ["gov close"],
    changes: "TWO PHASES, because the two things it does carry different authority. In a CODE repo the project branch merges back into the branch it was cut from — an authorized automatic merge, no pull request, done locally with git. In the GOVERNANCE repo it opens a pull request and leaves it: that branch proposes org-wide knowledge and a PERSON merges it. So the first run runs the gate, merges and pushes every code repo, archives their project branches, opens the close pull request and closes the board — the project is complete at that point whether the proposal is later merged, rejected or abandoned. If the branch changes `policies/` and `gov rules propose` already ran on it, close then writes the new pull request's number into the rows' stamps and the `policies/CHANGELOG.md` entry and pushes that as your own commit — never a bot's. It deliberately does NOT archive the governance branch, because that branch is the open pull request's head and deleting it would close the request unmerged. Re-run `gov close` after someone merges, and it tags and deletes that branch. If the board cannot be closed, close still succeeds and says `board: not closed — <why> (<detail>)` (denied or unreachable)",
    exit: [...EXIT_USUAL,
      { code: 1, means: "the knowledge gate refused — what is missing is named, and nothing was merged" },
      { code: 1, means: "the close pull request is still open — a person merges it, then re-run to archive the branch" }],
    seeAlso: ["merge", "knowledge"],
  },
  { name: "pause", audience: "agent", summary: "pause the current project", usage: "", where: "PROJECT",
    examples: ["gov pause"], changes: "labels the anchor issue and moves the board item — the project stays exactly where it is on disk",
    exit: EXIT_USUAL, seeAlso: ["resume", "cancel", "status"] },
  { name: "resume", audience: "agent", summary: "resume a paused project", usage: "", where: "PROJECT",
    examples: ["gov resume"], changes: "labels the anchor issue and moves the board item", exit: EXIT_USUAL, seeAlso: ["pause", "status"] },
  { name: "cancel", audience: "agent", summary: "cancel the current project", usage: "", where: "PROJECT",
    examples: ["gov cancel"], changes: "labels the anchor issue and closes the board — or prints `board: not closed — <why> (<detail>)`. Branches and clones are left alone",
    exit: EXIT_USUAL, seeAlso: ["close", "pause"] },
  {
    name: "repo", audience: "you",
    summary: "install the repository controls framework-specification.md §7.3 requires — or say why the platform will not",
    usage: "protect [plan|apply] [--repo <owner/name>] [--branch <name>] [--repo-dir <path>] [--check <name>]",
    where: "GOVERNED — it acts on a repository, and reads the posture from policies/governance.yaml",
    args: [{ name: "protect <plan|apply>", what: "plan (the default — prints what it WOULD change, per setting, and writes nothing) · apply (writes it)" }],
    flags: [
      { name: "--repo <owner/name>", what: "a participating CODE repository — run it once per linked code repo. Without it, this organization's governance repo" },
      { name: "--branch <name>", what: "the branch to protect (default: `default_branch` for the governance repo, `default_code_branch` for a code repo)" },
      { name: "--repo-dir <path>", what: "the clone to write `.github/workflows/approver-check.yml` into. Defaults to the governance repo; required for a code repo" },
      { name: "--check <name>", what: "the approver-verifying check, if your organization renamed it (default `approver-check`)" },
    ],
    examples: ["gov repo protect", "gov repo protect apply", "gov repo protect plan --repo acme/billing"],
    changes: "`plan` changes nothing at all. `apply` writes the branch-protection settings §7.3 requires (a pull request, at least one approving review, administrators included, and the approver check as a required check) through `gh api`, then RE-READS the branch and reports from the re-read — never from the write's exit code. Under `hard` it also makes every rule's own check required: each in-force GATE binding on a pull request, read from the governance repo's default branch and named exactly as the `gov-checks` workflow names its job (`<GOV-ID> · pull_request`) — the governance repo gets the `vcs.gov-repo` bindings, a code repo the `vcs.code-repo` ones — and it adds a branch ruleset that blocks force pushes on `BRNCH-*` (GOV-FRM-466), re-read the same way. It copies the framework's `approver-check` workflow into the clone's `.github/workflows/`, asking for the organization's runner (`ci.runs_on` in policies/governance.yaml; unset, the runner the installed copy already names, else `ubuntu-latest`) — a value it cannot use stops it before anything is written — and it will not make a check required until the workflow that reports it (`approver-check`, or `gov-checks` from `gov check install`) is on the branch, because a required check that has never run leaves every pull request pending for ever. It respects `governance_posture`: under `soft` — the default when none is recorded — it installs nothing and lists the checks as \"would be required under hard\"; with a value it does not recognise it refuses. On a private repo whose GitHub plan has no branch protection it says, in plain words, that hard posture needs a public repo or a paid plan, and that the checks stay `detected`",
    exit: [
      { code: 0, means: "done, confirmed by a re-read — or already correct, or a soft posture, which install nothing" },
      { code: 1, means: "NOT protected: the platform refused (GitHub Free + private — §11.2 names the three ways forward), gov could not read the branch, its rulesets or the rules, the posture value is not one gov knows, or a workflow must land first" },
      { code: 2, means: "usage" },
    ],
    seeAlso: ["doctor", "rules", "upgrade"],
  },
  {
    name: "pack", audience: "you",
    summary: "compliance packs (SOC 2 CC8, RBI change management) — list them, or propose adopting one",
    usage: "[list | add <id>]",
    where: "GOVERNED — needs the paid module, gov-check (a subscription); without it each says so in one line",
    args: [{ name: "<id>", what: "a pack id from `gov pack list`, e.g. soc2-cc8, rbi-cm" }],
    examples: ["gov pack list", "gov pack add soc2-cc8"],
    changes: "`list` changes nothing. `add` opens a POLICY pull request against the governance repo's default branch: a new branch, made in a temporary worktree, adding the pack's policy text at `policies/common/packs/<id>.md` and its control map at `policies/packs/<id>.yaml`. It never writes `policies/` in place, never touches your own checkout, and never pushes the default branch — the pack is adopted only when the Policy Owner merges the pull request",
    exit: [
      { code: 0, means: "list: shown (or no module — one line). add: the pull request is open" },
      { code: 1, means: "add: no module here, no such pack, or a git/gh step failed (the commands to finish by hand are printed)" },
      { code: 2, means: "usage" },
    ],
    seeAlso: ["check"],
  },
  {
    name: "check", audience: "you",
    summary: "run one rule's checks for the event that fired, install the workflow that runs them, or say whether it is current",
    usage: "<run <GOV-ID> --resource <r> --event <e> | install [--repo <path> | --all [--project <id>] [--prune]] [--gov-package <spec>] | status [--project <id>] [--gov-package <spec>]>",
    where: "GOVERNED — `run` is what the rendered `gov-checks` workflow calls in GitHub Actions; `install` writes that workflow; `status` compares it",
    args: [
      { name: "run <GOV-ID>", what: "run the rule's checks bound to --resource · --event. Rules are read from the governance repo's DEFAULT branch; the event from GITHUB_EVENT_PATH / GITHUB_EVENT_NAME / GITHUB_REPOSITORY. A rule bound to gov-builtin/rules-propose checks the policy pull request first — it reads, and never writes. An org `bash`/`python` action runs from `policies/actions/<name>/` as the DEFAULT branch has it (never the change under review), in --repo-dir, with no GitHub or gov token unless its action.yaml says `needs: [github]`: exit 0 passes, 1 misses, anything else or a timeout cannot tell. An org `gh-action` runs only as a step of the rendered workflow (from the default branch's copy); `run` reads that step's outcome, and anywhere else it cannot tell (\"runs in CI only\")" },
      { name: "install", what: "render every in-force binding for one repository into `.github/workflows/gov-checks.yml` — the governance repo gets vcs.gov-repo and pms.issue, a code repo vcs.code-repo. Every job runs on the organization's runner (`ci.runs_on` in policies/governance.yaml; `ubuntu-latest` when unset). While `ci.runs_on` is set it also sets the `runs-on:` lines — and only those — of the repository's `gov-validate.yml` to it, naming each line it changed" },
      { name: "install --all", what: "the same for the governance repo AND every code repo linked to the project's board, at its clone under the work root. Writes only where the repo's current branch is the project's project or task branch — a repo on any other branch is refused, with the reason. Reports each repo written / unchanged / refused, then prints the git and `gov merge` (or `gh pr create`) commands to land it" },
      { name: "status", what: "for each repo in scope, compare the installed workflow with what install would write now: in-sync, stale, missing, or cannot tell (not cloned, not git, the board unreadable). `gov doctor` shows it as one row" },
    ],
    flags: [
      { name: "--resource <r>", what: "run: the catalog resource the event came from (`vcs.gov-repo`, `vcs.code-repo`, `pms.issue`, …)" },
      { name: "--event <e>", what: "run: the event (`pull_request`, `push`, `closed`, …)" },
      { name: "--repo-dir <path>", what: "run: the checked-out repository the changeset is read from (default: the governance repo)" },
      { name: "--repo <path>", what: "install: the working tree to write into (default: the governance repo); any other path is a linked code repo" },
      { name: "--all", what: "install: every repo of the project — the governance repo and the board's linked code repos" },
      { name: "--project <id>", what: "install --all, status: the project (PRJ-<n>-<slug>, or its board number) instead of the one the governance repo's branch names" },
      { name: "--gov-package <spec>", what: "install, status: what the workflow installs with `npm install -g` (default: the version an installed copy already pins — `gov upgrade` pins the gov that wrote it — else this gov, pinned to its version) — a packed tarball's URL or path, to test a commit before it is released" },
      { name: "--prune", what: "install --all: remove a workflow gov wrote earlier in a repo no rule binds any more (a file gov did not write is never touched)" },
    ],
    examples: ["gov check run GOV-FRM-086 --resource vcs.gov-repo --event pull_request", "gov check install", "gov check install --repo ~/.gov/acme/projects/PRJ-7/billing", "gov check install --all", "gov check status --project PRJ-7"],
    changes: "`run` changes nothing in the repository. On a failed check of an event that already happened (a push, an issue closed) it opens a `gov-violation` issue for the Policy Owner and runs the catalog's undo, if one is declared; on a gate it may request reviews from section owners. On a policy pull request whose rule rows are stale, whose changed section is unreviewed, or whose version, snapshot, stamps or changelog entry (its pull request number included) are missing, `gov-builtin/rules-propose` fails and names what the author runs — `gov rules propose` on the branch, then commit and push; it never runs a model and never pushes a commit (a bot's commit holds a private repository's workflows at \"waiting for approval to run\"). `install` writes the workflow file into the working tree and stops — it never commits, pushes, or changes repository settings; under hard posture it prints the settings to apply. `install --all` reads the project's board (one `gh` read) and writes, or with `--prune` removes, only on a project or task branch — never a default branch; when the org has no GitHub App recorded it still writes, after saying the code repos' workflows need `gov app setup`. `status` changes nothing",
    exit: [
      { code: 0, means: "run: passed; or failed on an event that already happened (a violation record was opened); or could not tell under SOFT posture (a warning says so). install: written, unchanged, or nothing to write. status: every repo in sync" },
      { code: 1, means: "run: failed on a gate event; or could not tell under HARD posture. install: the rules could not be read, so nothing was written; with --all, also when any repo was refused or could not be told. status: any repo stale, missing, or cannot tell" },
      { code: 2, means: "usage" },
    ],
    seeAlso: ["app", "repo", "rules", "validate"],
  },
  {
    name: "app", audience: "you",
    summary: "create the org's GitHub App that lets code repos' checks read the governance rules, check it, and rotate its key",
    usage: "<setup | check | rotate> [--project <id>] [--key-from-stdin | --key-file <path>]",
    where: "GOVERNED — run by an owner of the GitHub organization, once per organization (rotate: when a repo is added or a key leaks)",
    args: [
      { name: "setup", what: "create the App gov-<org_slug> with GitHub's App-manifest flow: open the printed local page in a browser on this machine, confirm on GitHub, and gov stores the App's client id and private key as GOV_APP_CLIENT_ID and GOV_APP_PRIVATE_KEY wherever they reach — organization secrets where the plan is paid or the repo public, repository secrets on each private repo of the governance repo and the project's code repos on the Free plan — then prints the install URL" },
      { name: "check", what: "verify the App exists, is installed on the org, can read the governance repo's default branch, and that its secrets reach every repository that needs them. Each failure names the repo and the fix" },
      { name: "rotate", what: "put a NEW private key on every repository that needs it (a repo added later, or a key that leaked). GitHub has no API that makes a key: without a key gov prints the App's page to generate one; then it reads the key, sets the secrets, and names the old key to delete there" },
    ],
    flags: [
      { name: "--project <id>", what: "the project whose linked code repos need the secrets (default: the governance repo's project branch)" },
      { name: "--key-from-stdin", what: "rotate: read the new private key from stdin" },
      { name: "--key-file <path>", what: "rotate: read the new private key from this file, which gov DELETES after use" },
    ],
    examples: ["gov app setup", "gov app check", "gov app rotate --key-file ~/Downloads/gov-acme.private-key.pem"],
    changes: "`setup` creates a private GitHub App owned by the organization (contents and metadata read-only, no webhook), sets its two Actions secrets through `gh secret set` — on the organization where org secrets reach, and on each repository that needs its own copy (on GitHub Free, org secrets never reach a private repository) — and records the App's public identity (client id, slug, the key's fingerprint) under `services.github_app` in org-config.yaml, uncommitted. The private key goes on gh's stdin only: it is never written to disk, printed or logged. Installing the App on the governance repo is a step you take in the browser. `rotate` sets the same secrets from a new key, deletes a `--key-file` after use, and updates the recorded fingerprint, uncommitted; deleting the old key is a step you take on the App's page. `check` changes nothing",
    exit: [
      { code: 0, means: "setup: the App was created and its secrets stored (or it already existed). check: everything holds. rotate: every secret was set" },
      { code: 1, means: "setup/rotate: nothing came back from GitHub, no key was given, or a step failed — the output says which and what to do. check: something is missing, or gov could not tell (offline, or your login may not look)" },
      { code: 2, means: "usage" },
    ],
    seeAlso: ["check", "doctor"],
  },
  {
    name: "evidence", audience: "you",
    summary: "verify the org's signed evidence ledger (free, offline — for auditors too), turn the ledger on for the org, or generate an auditor report (subscription)",
    usage: "verify [--from <YYYY-MM-DD>] [--to <YYYY-MM-DD>] [--gov-home <path>] [--test-roots] | enable [--gov-home <path>] | report --pack <id> --from <YYYY-MM-DD> --to <YYYY-MM-DD> [--repo <name>] [--format md|json|html] [--gov-home <path>]",
    where: "verify: anywhere — a clone of the evidence branch (`gov/evidence`) is all it needs; no licence, no network, no org-config.yaml. enable: GOVERNED, run once by an owner of the GitHub organization",
    args: [
      { name: "verify", what: "walk the evidence chain month by month: every entry's number and `prev` link, its signature, and its writer's certificate (a lease from a Svayam root key shipped in gov, or a root that one endorsed in `evidence/keys/roots.json`); re-hash every chained segment against its entry's sha256, check each record line is canonical and valid, and check each seal's count, root and signature. Lists gaps — runs whose evidence was NOT created — which are never a pass. Every break names the segment and line, or the chain file and entry" },
      { name: "enable", what: "turn the evidence ledger on for the organization, once: create the branch `gov/evidence` in the governance repo as an orphan (evidence/README.md, evidence/keys/roots.json), a ruleset on it that refuses force pushes and deletion for everyone, and the org's own GitHub App \"<org> gov evidence\" (repository contents: write, nothing else) through GitHub's App-manifest flow — open the printed local page in a browser on this machine. The App's client id and private key become the org Actions secrets GOV_EVIDENCE_APP_CLIENT_ID and GOV_EVIDENCE_APP_PRIVATE_KEY. Each step already done is skipped, so running it again changes nothing" },
      { name: "report", what: "generate an auditor report for a compliance pack over a date window, organised by control (what was checked, outcomes, exceptions, gaps shown as gaps, agent vs human, a reproducible sample) and commit it on `gov/evidence` under `evidence/reports/<pack>/<from>_<to>/` (report.md, report.json, manifest.json, and report.html with --format html). The whole chain is verified first; a break stops the report and names the file and line. Needs the paid gov-check module (a subscription); without it, one line says so and nothing is written" },
    ],
    flags: [
      { name: "--from <date>", what: "verify: re-hash only segments dated on or after this day (the chain is still walked from its start: every link is needed). report: the first day of the window (required)" },
      { name: "--to <date>", what: "verify: re-hash only segments dated on or before this day. report: the last day of the window, inclusive (required)" },
      { name: "--pack <id>", what: "report: the compliance pack to report on (see `gov pack list`) (required)" },
      { name: "--repo <name>", what: "report: only changes in this code repository" },
      { name: "--format <md|json|html>", what: "report: the readable file to write besides the always-written report.json and manifest.json (default md)" },
      { name: "--gov-home <path>", what: "enable: the governance repo whose org-config.yaml names the org and repo. report: the governance repo (or a clone of `gov/evidence`) whose `origin` holds the evidence branch. verify: the folder to read: a checkout with `evidence/` at its top, or the gov repo, whose `origin/gov/evidence` (else local `gov/evidence`) branch is read through git without fetching (default: the governance repo gov resolves)" },
      { name: "--test-roots", what: "also trust `test-*` root keys listed in `evidence/keys/roots.json` — for a ledger written by a test issuer only; the output says so" },
    ],
    examples: ["gov evidence verify", "gov evidence verify --gov-home ~/audit/acme-evidence --from <first-day> --to <last-day>", "gov evidence enable", "gov evidence report --pack soc2-cc8 --from <first-day> --to <last-day>"],
    changes: "`report` writes only on the evidence branch: in a temporary worktree of `origin/gov/evidence` it commits the report files and pushes `gov/evidence` fast-forward only, then removes the worktree — your checkout and the default branch are never touched; nothing leaves your environment. `verify` changes nothing — it reads; reading the branch through git writes a temporary copy that is removed before it returns. `enable` creates, on GitHub, the branch `gov/evidence` (a new orphan commit — the default branch is never touched), the ruleset \"gov evidence\", a private GitHub App owned by the organization, and two org Actions secrets (the private key goes on gh's stdin only: never printed, logged or written to disk). Installing the App on the governance repo alone is a step you take in the browser",
    exit: [
      { code: 0, means: "verify: the ledger is whole: every link, hash, seal, signature and writer certificate holds (gaps, if any, are listed). enable: every step is done (or was already). report: the report is committed on `gov/evidence` (or was already there)" },
      { code: 1, means: "verify: a break — each is named, with the file and line or chain entry; or there was no evidence to read. enable: a step failed (✗ names it and the fix); steps already done stay done. report: no subscription module here, a broken chain (named), or the push to `gov/evidence` failed — nothing changed there" },
      { code: 2, means: "usage: an unknown subcommand, or a date that is not YYYY-MM-DD, or --from after --to" },
    ],
    seeAlso: ["check", "app", "pack"],
  },
  {
    name: "licence", audience: "you",
    summary: "sign in with your gov personal key, see your organization's plan, and install the paid evidence module",
    usage: "<login [--key-from-stdin] | status | install [--spec <version-range>]>",
    where: "anywhere — your own machine; CI uses its OIDC token instead (no personal key)",
    args: [
      { name: "login", what: "paste the personal key you generated in the Svayam portal (Account → Keys). gov stores it in your OS keychain — macOS keychain, the Secret Service through secret-tool on Linux, Windows Credential Manager — and never in a file; it is never shown. Where no keychain exists, put it in GOV_LICENCE_KEY instead. When gov-check is installed it is handed the key to take its first lease" },
      { name: "status", what: "where your key is (keychain, GOV_LICENCE_KEY, or not set), whether gov-check is installed, and what it reports: state (licensed, grace, refused, absent), organization, plan, entitlements and when the lease expires. Open gov never judges a licence itself — this is the module's answer" },
      { name: "install", what: "exchange your personal key at the licence service for a registry token that lasts about 15 minutes, and install @svayam/gov-check with it into $XDG_DATA_HOME/gov/gov-check (%LOCALAPPDATA%\\gov\\gov-check on Windows; GOV_CHECK_HOME overrides), where gov finds it. The token reaches npm only through the environment" },
    ],
    flags: [
      { name: "--key-from-stdin", what: "login: read the key from stdin instead of a hidden prompt (for a script)" },
      { name: "--spec <version-range>", what: "install: the gov-check versions to accept (default ^2.0.0-next.0, the line that fits this gov)" },
    ],
    examples: ["gov licence login", "gov licence status", "gov licence install"],
    changes: "`login` writes your personal key to the OS keychain (service `gov`, account `gov-licence/personal-key`) and nothing else. `install` sends your personal key to gov.svayamtech.com for a short-lived registry token — the only data that leaves your machine — and writes a package.json and an .npmrc that names the token's environment variable (never the token) into the install folder, then runs npm there. `status` changes nothing",
    exit: [
      { code: 0, means: "login: stored. status: licensed, or in grace. install: installed" },
      { code: 1, means: "login: no key, not a gov personal key, or no keychain (use GOV_LICENCE_KEY). status: not installed, refused or absent — the lines say why. install: no key, the service refused, or npm failed" },
      { code: 2, means: "usage" },
    ],
    seeAlso: ["evidence", "check", "npm"],
  },
  {
    name: "npm", audience: "you",
    summary: "install a Svayam package your licence entitles (gov-cicd, gov-infra) with your gov personal key",
    usage: "install <@svayam/package>[@version-range] [--global]",
    where: "anywhere — your own machine or an AI agent's; the key comes from `gov licence login` or GOV_LICENCE_KEY",
    args: [
      { name: "install <@svayam/package>", what: "exchange your personal key at the licence service for a registry token that lasts about 15 minutes and reaches only the packages your licence entitles (Enterprise: @svayam/gov-cicd for deploy, @svayam/gov-infra for infra), then run `npm install` with it. The token reaches npm only through that run's environment; nothing that holds it outlives the run, so no ~/.npmrc line is left to expire. For @svayam/gov-check use `gov licence install`" },
    ],
    flags: [
      { name: "--global", what: "install globally (npm install --global), e.g. to put `gov-cicd` on your PATH" },
    ],
    examples: ["gov npm install @svayam/gov-cicd --global", "gov npm install @svayam/gov-cicd@1.10.1"],
    changes: "sends your personal key to gov.svayamtech.com for a short-lived registry token — the only data that leaves your machine besides npm's own requests — writes a private npm config for the one run (your own ~/.npmrc minus its npm.svayamtech.com lines, plus a line naming the token's environment variable, never the token) and removes it when npm exits. Your ~/.npmrc is not changed",
    exit: [
      { code: 0, means: "installed" },
      { code: 1, means: "no personal key, the licence service refused, or npm failed (a 401/403 usually means the package is not among your licence's entitlements)" },
      { code: 2, means: "usage: not `install`, not an @svayam package, or @svayam/gov-check (use `gov licence install`)" },
    ],
    seeAlso: ["licence"],
  },
  {
    name: "rules", audience: "you",
    summary: "propose rules from your policy prose, render the rule stores into what agents read, and report on them",
    usage: "<build|check|report|reload> [--working-tree] | show <id> | propose [--all] [--pr <n>]",
    where: "GOVERNED",
    args: [
      { name: "<mode>", what: "build (write) · check (verify, write nothing; fails on a stale file or a stale rule row) · report (the numbers only) · reload (attest that you restarted your session, after the rules changed) · show (print one rule) · propose (read each changed policy section with your organization's approved model and propose its rules, asking you only where your intent is unclear)" },
      { name: "<id>", what: "a GOV id (GOV-FRM-012), or a retired POL number, which resolves to the rule that carries it now or to why none does" },
    ],
    flags: [
      { name: "--working-tree", what: "read the rule stores from disk instead of the ratified branch — for drafting; an agent is still governed by the default branch" },
      { name: "--all", what: "propose: also read sections that have no rules yet, though unchanged — the first extraction of a seeded policy" },
      { name: "--pr <n>", what: "propose: the pull request the change goes in (default: the one open for this branch). Without one, everything is written all the same, and the CHANGELOG entry says `_not yet open_` until a later run — or `gov close`, as it opens the pull request — names the number" },
    ],
    examples: ["gov rules report", "gov rules build", "gov rules propose", "gov rules propose --all --pr 12", "gov rules reload", "gov rules show POL-086b"],
    changes: "`build` renders `framework/rules/rules.yaml` and `policies/rules/rules.yaml` into the nine agent instruction files (the resident tier in Part A), `agent/harness/rule-map.md`, one skill per policy section with C02/C03 agent rules and one per active lifecycle step (`gov-lifecycle-intent|spec|plan|build`), under `agent/harness/` once in the shared `.agents/skills/` (read natively by Cursor and Gemini, and indexed in the instruction file of every agent with no verified location) and in `.claude/skills/` for Claude, deleting a generated skill whose section was renamed or removed (and any left in the retired `.cursor/skills/`) — never one gov did not generate; policy prose is never touched. `check` writes nothing and fails when a generated file is stale or a generated skill is no longer wanted, or when a rule row is pending re-review because its source section changed since it was approved (`gov rules propose` re-reads it). `report` and `show` write nothing at all. A rule-store error, or a resident tier over its cap, STOPS the build — nothing is written and the reason is printed. `reload` clears the `rules-pending` marker that `gov sync`/`gov upgrade` left when the rules changed, and records in the run log that YOU attested to restarting your agent session — who, when, which rules hash. It is not a way to avoid restarting: a session that did not restart is still reading superseded rules, and the log now names whoever said it had. `propose` runs on the branch you are editing: it sends each changed section to the model your organization approved in `policies/governance.yaml` (on the default branch) — a change that rewords no section (the title page, say) needs no model and gets only the deterministic writers; a section that needs reading with no approved model stops the run, naming that section — asks you at the terminal only where the intent is unclear, and writes `policies/rules/rules.yaml`, `policies/ownership.yaml`, `policies/VERSION`, the frozen snapshot `policies/history/<previous>/`, the rows' stamps and the `policies/CHANGELOG.md` entry. gov issues every new id; the model never does. Each step skips when already done, so running it again writes nothing new. An unanswered question stops it with nothing written. It never commits: you commit what it wrote, in your own name. On a policy pull request a check only says whether this was done; it never writes there",
    exit: [{ code: 0, means: "done" }, { code: 1, means: "a rule-store error, a resident tier over its cap, a stale file, or a stale rule row; propose: a question left unanswered, a section to read and no approved model, or sections that did not settle — nothing was written" }, { code: 2, means: "usage" }],
    seeAlso: ["knowledge", "doctor", "validate"],
  },
  {
    name: "knowledge", audience: "agent",
    summary: "search and read the org's knowledge — or propose a change to it",
    usage: "search <text> [--json] | show <path> | list [<prefix>] | <propose|submit|archive> <slug>",
    where: "GOVERNED",
    args: [
      { name: "<text>", what: 'what you are looking for; every word must appear. "quote a phrase" to keep it together' },
      { name: "<path>", what: "a path search printed, its tail, or the file name alone" },
      { name: "<slug>", what: "a short kebab-case name for a change, e.g. deploy-policy" },
    ],
    flags: [
      { name: "--json", what: "the same answer as data — how an agent retrieves knowledge (no service, no network)" },
      { name: "--limit <n>", what: "how many results to show (default 20)" },
      { name: "--description <text>", what: "why the change matters (submit)" },
    ],
    examples: [
      'gov knowledge search "data classification"',
      "gov knowledge show framework-specification.md",
      "gov knowledge list policies/",
      "gov knowledge propose deploy-policy",
    ],
    changes: "`search`/`show`/`list` change nothing — they read the markdown already in your workspace (org knowledge, policies, framework docs and every project's knowledge). `propose` creates and pushes a knowledge branch; `submit` opens the pull request to whoever owns that area; `archive` retires a knowledge file on a branch",
    exit: EXIT_USUAL, seeAlso: ["close", "validate"],
  },
  {
    name: "project", audience: "you", where: "GOVERNED",
    summary: "create a project — its board and anchor issue together, assigned to you",
    usage: "<name> [--repo <owner/name>[,<owner/name>…]] [--seed]",
    args: [{ name: "<name>", what: "what the board is called — gov seed makes the project id from it" }],
    flags: [
      { name: "--repo <owner/name>[,…]", what: "the code repositories that take part (an issue in each, on the board); the governance repo always does" },
      { name: "--seed", what: "then run `gov seed <board-url>` — a seeded workspace in one command" },
    ],
    examples: ['gov project "Invoice API v2" --repo acme/invoice-api', 'gov project "Policy refresh" --seed'],
    changes: "checks the board contract first (a name, a readable governance repo, you, each --repo readable) and creates NOTHING if one fails; then creates the board, the anchor issue in the governance repo (label anchor, assigned to you, on the board) and one issue per --repo on the board. If a later step fails it lists exactly what exists and exits 1",
    exit: EXIT_USUAL, seeAlso: ["seed", "issue"],
  },
  {
    name: "issue", audience: "agent",
    summary: "create an issue — assigned to you, on the board",
    usage: "[<org>/<repo>] --title <t> [--body <b>|--body-file <f>] [--board <n>] [--intent <NN>]  |  --from <upstream-issue-url> [--board <n>] [--intent <NN>]",
    flags: [
      { name: "--title <t>", what: "the issue's title" },
      { name: "--body <b> · --body-file <f>", what: "its body, inline or from a file" },
      { name: "--from <url>", what: "mirror an upstream issue into this org" },
      { name: "--board <n>", what: "the board to add it to (default: the current project's)" },
      { name: "--intent <NN>", what: "tag it into intent <NN> of the project (label gov-intent:<NN>)" },
    ],
    examples: ['gov issue --title "the picker paginates unevenly"', 'gov issue --title "retry the upload" --intent 03', "gov issue --from https://github.com/other/repo/issues/9"],
    changes: "creates the issue through the work tracker, assigned to you, adds it to the board and sets the intent label; anything that could not be done is reported and exits 1",
    exit: EXIT_USUAL, seeAlso: ["task", "manage"],
  },
  {
    name: "signal", audience: "you", where: "PROJECT",
    summary: "tell another project something — ask, depends, notice; hand items over or merge; list and acknowledge",
    usage: "ask|depends|notice --to <PRJ-n-slug> --title <t> [--body-file <f>] [--items <a,b>]  |  handover --to <PRJ> --title <t> --items <a,b>  |  merge --to <PRJ> --title <t>  |  list [--add]  |  ack <signal-url> [--answer <a>]  |  send <draft.md>",
    flags: [
      { name: "--to <PRJ-n-slug>", what: "the project the signal is for" },
      { name: "--title <t> · --body-file <f>", what: "what it says" },
      { name: "--items <a,b>", what: "depends: the items that wait on the answer (default: this project's anchor); handover: the items that move" },
      { name: "--add", what: "list: put incoming signals that are missing from this project's board onto it" },
      { name: "--answer <a>", what: "ack: the answer an ask or depends is closed with" },
    ],
    examples: ['gov signal ask --to PRJ-119-gov-iam --title "which claim carries the tenant?"', "gov signal list", "gov signal send projects/PRJ-121-x/signals/drafts/iam.md"],
    changes: "creates one issue in the governance repo (label gov-signal:<kind>) on both projects' boards; depends blocks this project's anchor; ack comments and closes it. handover moves items between the boards; merge moves every item, names the repos to add, and closes this project's board and anchor (owner of both boards only). A person confirms each one — refused inside an agent session (agents write drafts)",
    exit: EXIT_USUAL, seeAlso: ["issue", "status"],
  },
  { name: "list", audience: "agent", summary: "list YOUR active projects", usage: "[--page <n>] [--limit <n>]",
    examples: ["gov list"], changes: "nothing", exit: EXIT_USUAL, seeAlso: ["list-all", "status", "work"] },
  { name: "list-all", audience: "agent", summary: "list ALL the org's projects", usage: "[--page <n>] [--limit <n>]",
    examples: ["gov list-all"], changes: "nothing", exit: EXIT_USUAL, seeAlso: ["list", "manage"] },
  { name: "status", audience: "agent", summary: "the current project's status, owners and board",
    usage: "[<project-id | board-number>]", examples: ["gov status", "gov status PRJ-43-billing"],
    changes: "nothing", exit: EXIT_USUAL, seeAlso: ["list", "anchor"] },
  { name: "anchor", audience: "agent", summary: "show the current project's anchor issue", usage: "", where: "PROJECT",
    examples: ["gov anchor"], changes: "nothing", exit: EXIT_USUAL, seeAlso: ["status", "manage"] },
  {
    name: "manage", audience: "agent", summary: "project access — assign and unassign owners",
    usage: "<assign|unassign> <github-login> [--board <n>]",
    examples: ["gov manage assign @alice", "gov manage unassign @bob --board 43"],
    changes: "assigns or unassigns the person on the project's anchor issue, which is what grants access",
    exit: EXIT_USUAL, seeAlso: ["status", "list-all"],
  },
  {
    name: "onboard", audience: "agent", summary: "onboard a repository into the framework",
    usage: '<repo-url> --owner <owner> --description "<text>"',
    examples: ['gov onboard https://github.com/acme/api --owner platform --description "the public API"'],
    changes: "adds the repo's knowledge scaffold and registers it for the org",
    exit: EXIT_USUAL, seeAlso: ["add-repo", "knowledge"],
  },
  {
    name: "validate", audience: "agent", summary: "validate the workspace, or the shipped content",
    usage: "[--suite <name>]", examples: ["gov validate"],
    changes: "nothing — it reads and reports", exit: [{ code: 0, means: "everything the validators check passed" }, { code: 1, means: "at least one validator failed; each is named" }],
    seeAlso: ["doctor", "knowledge"],
  },

  // ── building gov itself (hidden from the overview) ─────────────────────────────────────────────────────
  {
    name: "bump-version", audience: "maintainer", summary: "bump the CLI and content version together",
    usage: "<x.y.z>", examples: ["gov bump-version 1.3.0"],
    changes: "writes publish/actions/ts/package.json and publish/content/VERSION in the framework repo",
    exit: EXIT_USUAL, seeAlso: ["publish"],
  },
  {
    name: "publish", audience: "maintainer", summary: "the pre-publish gate — never publishes by hand",
    usage: "", examples: ["gov publish"],
    changes: "nothing: it runs the readiness gate (version-sync) and reports. Publishing is gov-cicd's",
    exit: [{ code: 0, means: "ready to publish" }, { code: 1, means: "a blocker; each is named" }],
    seeAlso: ["bump-version", "validate"],
  },
  {
    name: "deps", audience: "maintainer", summary: "retired — `gov doctor` reports the same prerequisites",
    usage: "", examples: ["gov doctor"], changes: "nothing", exit: [{ code: 2, means: "it says where it went" }],
    seeAlso: ["doctor"],
  },
];

export const specOf = (name: string): CommandSpec | undefined => COMMAND_SPECS.find((c) => c.name === name);
export const specsFor = (audience: Audience): CommandSpec[] => COMMAND_SPECS.filter((c) => c.audience === audience);
