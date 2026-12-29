// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The `prj` bin composition (SDD-011) — assemble the real environment and route.
 * Resolve the gov workspace (model A, active-org anchored) → load org-config →
 * build the git/gh/fs adapters → run the command. `git`/`gh` are the only
 * external tools; no bash/python. This is the integration seam; the pure router
 * (dispatch.ts) is exhaustively unit-tested.
 */
import { LIFECYCLE_POLICY_PATH } from "../intent/lifecycle-policy.js";
import { AGENT_SESSION_ENV } from "../signal/model.js";
import { signalCommand } from "./signal-verb.js";
import { repoNameFromUrl } from "../lifecycle/repo.js";
import { placeDir } from "./place-dir.js";
import { projectCommand } from "./project-verb.js";
import { startFromIssues, workPositional } from "./work-from-issues.js";
import { offerClose } from "./offer-close.js";
import { looksLikeIssueRefs } from "../project/start-from-issues.js";
import { createGovProject } from "../project/create.js";
import { boardListsAnchor } from "../project/board-wait.js";
import * as path from "node:path";
import * as os from "node:os";
import * as fsSync from "node:fs";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
// `spawn` only, and only to hand the TERMINAL to an agent (detached, or with inherited stdin): everything else
// goes through run-process.ts so it is logged. The two launches log themselves at the call site.
import { spawn } from "node:child_process";
import { githubOrgIdProvider } from "./org-id.js";
import { AFTER_UPDATE, formatSelfUpdatePlan, installKindOf, npmBeside, resolveTarget, selfUpdatePlan } from "../maintain/self-update.js";
import { run as runProcess, tryRun as tryRunProcess, ok as okProcess, runInteractive, runResult, plan as planSpawn } from "../run-process.js";
import type { SpawnPlan } from "../win-spawn.js";
import { ownerOnlyAclArgv, windowsLinkPlan } from "./windows.js";
import { runSetup } from "../setup/setup-run.js";
import type { SetupPreAnswers } from "../setup/interview.js";
import { log, closeLog, cacheLogin, cachedLogin, phase } from "../log.js";
import { readExistingOrgConfig, deriveOrgConfig } from "../setup/setup.js";
import { parseTarget, preflight as createPreflight, explainFailure, findExistingGovernanceRepo, waitForTemplateContent, canAdoptExisting, archivePathFor, INHERITED_DIRS, cleanSlateEntries, strayRootEntries, PER_PROJECT_TOKENS, setupTokenValues, renderManifest, selectSetupContent, substituteTokens, leftoverTokens, type CreateIo, type ManifestLine } from "../setup/create.js";
import { runMenu, type MenuContext, type MenuHandlers } from "./menu.js";
import { askWorkStart } from "./menu-work-start.js";
import { realTerminalFor } from "./real-tty.js";
import { vscodeCli } from "./agent-ways.js";

/** Is `id` among VS Code's extensions? Read with VS Code's own command; unreadable → no. */
const vscodeHasExt = (cli: string, id: string): boolean =>
  (tryRunProcess(cli, ["--list-extensions"]) ?? "").split(/\r?\n/).some((l) => l.trim().toLowerCase() === id.toLowerCase());
import { runWorkFlow, myProjects, agentLaunchSpec, helpTextOf, machineLabel, projectFromPath, kickoffPrompt, HEADLESS_EXEC, type AgentKind } from "./work-flow.js";
import { autorunCommand } from "../autorun/command.js";
import { recordStamp } from "../autorun/record.js";
import { verifyAgentContext } from "../lifecycle/root-protocol.js";
import { credentialNotice, planCredentialWrites, credentialsPathFor, storedCredential, storeIsPrivate } from "./agent-credentials.js";
import { snapshotGovernance } from "../lifecycle/governance-snapshot.js";
import { signInOptions, signInPrompt, parseSignInChoice, afterSkip, apiKeyIntro, type SignInFacts, type SignInMethod } from "./sign-in-choice.js";
import { askFns, type AskFns } from "./ask.js";
import { actLine, askLine, paint, reporter, useColor, wrap, type Reporter } from "./format.js";
import { desktopHint, preferCli, browserCaveat } from "./desktop.js";
/** One answer for the whole process: whether STDOUT can carry ANSI (#204). */
const stdoutColor = (): boolean => useColor({ isTty: process.stdout.isTTY === true, env: process.env });
/** The same question for STDERR, where every prompt and progress line goes (#204). The two
 *  streams are redirected independently, so they are asked separately. */
const stderrColor = (): boolean => useColor({ isTty: process.stderr.isTTY === true, env: process.env });
import { AGENT_CATALOG, harnessFileFor, type AgentCandidate } from "./agent-catalog.js";
import { prjResolveGov, resolveFailureMessage } from "../resolve/resolve-gov.js";
import { createNodeEnv, expandTilde } from "../resolve/node-env.js";
import { createNodeRegistryStore } from "../resolve/registry-store.js";
import { loadOrgConfigText } from "../config/work-root.js";
import { ORG_CONFIG_SCHEMA_PATH, orgConfigLoadNotes, parseOrgConfig } from "../config/org-config.js";
import { GOVERNANCE_PATH, readPosture, readGovernance, frameworkOwners } from "../config/governance.js";
import { checkCommand, renderForRepo } from "./check-verb.js";
import { createNodeActionExecutor } from "../rules/checks/executor.js";
import { appCheck, appCommand, ghRunner, readGithubApp } from "./app-verb.js";
import { startLoopback } from "./app-loopback.js";
import { randomBytes } from "node:crypto";
import { checkCommandAsync } from "./check-verb.js";
import { packCommand } from "./pack-verb.js";
import { createKeychain } from "../security/keychain.js";
import { ensureCheckModule, evidenceDoctorRow, noticeOnce, setEvidenceContext } from "../check-seam/evidence.js";
import { discoverModule } from "../check-seam/loader.js";
import { boardLinkedRepos, checkStatusReport, checksDiagnostic, type LinkedRepos, type ScopeDeps } from "./check-scope.js";
import { boardNumberFromBranch, boardNumberFromProjectId } from "../lifecycle/task.js";
import { rulesPropose, PROPOSE_USAGE } from "./rules-propose.js";
import { proposeOnPullRequest } from "./rules-propose-ci.js";
import { terminalChannel } from "../rules/propose/interview.js";
import { chooseModel, lazyModel } from "../rules/propose/providers/index.js";
import { ANTHROPIC_KEY_ENV } from "../rules/propose/providers/anthropic.js";
import { GEMINI_KEY_ENV } from "../rules/propose/providers/gemini.js";
import { defaultRef, loadCheckRuleSet } from "../rules/checks/ruleset-io.js";
import { fsTree } from "../rules/policy-pr/tree.js";
import { firstRunWorkflows, protectAtFirstRun, SETUP_COMMIT_SUBJECT } from "../setup/first-run-workflows.js";
import type { ModelSettings } from "../rules/propose/model-settings.js";
import type { Gh } from "../rules/checks/github-adapters.js";
import { withRepoOverrides } from "../config/repo-overrides.js";
import { assembleNeeds } from "../security/needs.js";
import { preflight, renderGap } from "../security/preflight.js";
import { createNodeFs } from "../lifecycle/fs-io.js";
import { createGitVcs } from "../lifecycle/vcs.js";
import { createGhBoard, retryTransient, type RunGh } from "../lifecycle/gh-board.js";
import { createGhIssues } from "../lifecycle/issues.js";
import { createGithubBoardWriter, ghRunFrom } from "../adapters/github/work-tracker.js";
import { builtInProviders, pickAdapter } from "../adapters/registry.js";
import { createGhAnchor } from "../lifecycle/anchor.js";
import { createGhPulls } from "../lifecycle/pulls.js";
import { makeCloneRepo } from "../lifecycle/code-repo.js";
import { createGhProjects } from "../lifecycle/project-list.js";
import { parseProtection, readProtection, type ProtectionFacts } from "../lifecycle/branch-protection.js";
import { runSuite } from "../governance/suite.js";
import { policyChecks } from "./diff-check-io.js";
import { formatDiffChecks } from "../rules/diff-check.js";
import { bumpVersion } from "../maintain/bump-version.js";
import { doctor, formatDoctorReport } from "../maintain/doctor.js";
import { ideAgents, ideFail, ideJson, ideOpen, ideProjects, ideStatus, parseIdeArgs, type IdeResult } from "./ide-verb.js";
import { planFixes, detectPackageManager, renderCommand, type FixStep, parseGrantedScopes, GH_SIGNED_IN_ARGS, GH_SCOPES_ARGS, wingetFailureLines, parseRegQueryPath, mergeWindowsPath } from "../maintain/fix-env.js";
import { checklist, finalStatus, MACHINE_STEPS, machineStepOf, stepHeading, stepEnding } from "./checklist.js";
import { checkDeps, formatDepsReport } from "../maintain/deps.js";
import { publishGate, formatPublishGate } from "../maintain/publish.js";
import { upgradePlan, formatUpgradePlan } from "../maintain/upgrade.js";
import { runUpgradeSync, runUpgradePr, fetchTemplateContent } from "../maintain/upgrade-run.js";
import { readBuildIdentity, selectUpgradeContent, type BuildIdentity } from "../maintain/build-identity.js";
import { contentLayoutOf, staleArtifactsIn } from "../maintain/upgrade-sync.js";
import { formatRuns, listRuns, selectRuns } from "../maintain/log-view.js";
import { coerce, formatPreferences, specFor, stringPref, type Preferences } from "../preferences.js";
import { didYouMean, helpFor, overview } from "./help-render.js";
import { COMMAND_SPECS } from "./help-spec.js";
import { pickerSettingsFromPreferences } from "./project-picker.js";
import { recogniseAccountFailure } from "./agent-account.js";
import { loadPreferences, savePreference } from "./preferences-io.js";
import { ensureLogin, runContext } from "./run-context.js";
import { logsRoot, redactArgv, newRunId, stateDir as personStateDir } from "../state-paths.js";
import { gatherGovernanceFacts, stampLines, withStamp } from "../lifecycle/governance-stamp.js";
import { buildRulesAt } from "./rules-lifecycle.js";
import { rulesFacts } from "./rules-verb.js";
import { clearPending, readPending } from "../rules-pending.js";
import { checkVersionCompat } from "../maintain/version-compat.js";
import { joinNamed, runFirstRun, type FirstRunIo, type OrgIdentity } from "./bootstrap.js";
import { processTerminal } from "./picker.js";
import { advanceSetup, loadSetupState } from "./setup-progress.js";
import { setupTrailDiagnostic } from "../setup/setup-state.js";
import { ensurePracticeProject, practiceCheckOwner, practiceEnforcement, practiceSlug, practiceSummary, PRACTICE_BOARD_TITLE } from "../lifecycle/starter-project.js";
import { parseAuthorizedAgents, readAuthorizedAgents, withAuthorizedAgents } from "../config/approved-agents.js";
import { renderCodeowners, unresolvedTokens, POLICY_OWNER_PATHS } from "../config/codeowners.js";
import { resolveRoles, ROLE_LIST_PATH } from "../config/role-list.js";
import { planAgentInstall } from "./agent-verb.js";
import { bashStdin, fetchVerifyRun, httpsFetch, scriptStepLine } from "./vendor-script.js";
import { adopterNextSteps, joinerNextSteps, closingLines } from "./next-steps.js";
import { finishInPlace, landSetupChanges } from "../setup/in-place-land.js";
import { firstPush, REMOTE_MOVED_HINT } from "../setup/first-push.js";
import { cloneGovRepo, cloneFailedLines } from "../setup/clone-gov-repo.js";
import { assessFrameworkCurrency, cannotStartWorkLines, policyOwnerFacts } from "../maintain/framework-currency.js";
import { parseArgv, flagStr, flagBool } from "./args.js";
import { route, routeOrg, type CliContext, type CommandResult } from "./dispatch.js";
import { orgAdd, orgUse } from "../resolve/org.js";
import { PACKAGE_NAME } from "../package-identity.js";
import { copyToClipboard } from "./clipboard.js";

/** Run a command, swallowing failures (returns undefined). */
/** Every `git`/`gh` probe in this file. Goes through the logged runner (run-process.ts), so a slow or
 *  surprising answer is on the record rather than on someone's screen. */
function tryRun(cmd: string, args: string[]): string | undefined {
  return tryRunProcess(cmd, args, { pgm: "gov-work:cli:main" });
}

/** Is a tool gov's checks need on PATH? Asked once per tool per `gov check` run in GitHub Actions (check-verb.ts). */
const toolOnPath = (tool: "git" | "gh"): boolean => okProcess(tool, ["--version"], { pgm: "gov-work:cli:check", fn: "toolOnPath" });

/**
 * What GitHub says about this adopter's standing in a repo (#194): may they push,
 * and do they have a fork of it under their own org? Both are one API call each,
 * and both are unknowable from `git ls-remote` — which is why "base branch 'dev'
 * does not exist" used to be the only thing a fork-based adopter was told.
 */
const repoStanding = (url: string, githubOrg: string): { canPush: boolean; forkUnderOrg: string | null } | undefined => {
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!m) return undefined;
  const [owner, name] = [m[1]!, m[2]!];
  const canPush = ((): boolean | undefined => {
    const out = tryRun("gh", ["api", `repos/${owner}/${name}`, "--jq", ".permissions.push"]);
    return out === undefined ? undefined : out.trim() === "true";
  })();
  if (canPush === undefined) return undefined;              // unknown is not "no"
  // A fork under the adopter's org, named the same, whose parent is this repo.
  const forkUnderOrg = owner.toLowerCase() === githubOrg.toLowerCase()
    ? null
    : ((): string | null => {
        const parent = tryRun("gh", ["api", `repos/${githubOrg}/${name}`, "--jq", ".parent.full_name // empty"]);
        return parent && parent.trim().toLowerCase() === `${owner}/${name}`.toLowerCase() ? `${githubOrg}/${name}` : null;
      })();
  return { canPush, forkUnderOrg };
}

/**
 * Fork mappings the last `seed` proposed (#194).
 *
 * Deliberately a handover, not a prompt: `route()` is synchronous and owns no
 * terminal, and the flow that called it — `runWorkFlow` — already holds a readline
 * on the one terminal there is. Two readers of the same terminal is how the first
 * two attempts at this question answered themselves.
 */
let pendingRepoOverrides: readonly { readonly from: string; readonly to: string }[] = [];

async function performAgentInstallReal(plan: ReturnType<typeof planAgentInstall>, ask: AskFns): Promise<boolean> {
    if (!plan.ok) return false;
    // HEADLESS INSTALLS, AND NEVER SIGNS ANYONE IN (#196, Q11). The consent for
    // installing already happened, in policy, by the Infrastructure Owner — that is
    // what an approved list IS. Authentication cannot be delegated to anybody, so
    // it is left, and the machine ends in a state `gov agent` can describe:
    // installed, not signed in.
    const headless = !process.stdin.isTTY;
    // NAMED PHASES AND TWO MARKS (#204). The arrow is under way, the tick is true now. It was
    // one mark doing both jobs, in a wall of text dense enough that a five-minute browser
    // sign-in arrived with no break before it.
    const r0 = reporter(stdoutColor());
    const say = (l: string): void => { process.stdout.write(`${l}\n`); };
    const sayAll = (ls: readonly string[]): void => { for (const l of ls) say(l); };

    sayAll(r0.phase(`Installing ${plan.agent.tool}`));
    // SHOWN BEFORE ANYTHING RUNS, with WHERE IT COMES FROM (#201). An adopter who approved a
    // vendor can only refuse a package that is not theirs if they are told which one it is.
    for (const s of plan.steps) say(r0.step(s.script ? scriptStepLine(s.script) : s.command.join(" ")));
    if (plan.agent.install?.url) say(r0.step(`Vendor: ${plan.agent.install.url}`));
    say("");

    let ok = true;
    for (const s of plan.steps) {
      say(r0.step(`${s.what}…`));
      if (s.script) {
        // DOWNLOADED ONCE, VERIFIED, AND THOSE BYTES RUN (#205, Q16 C) — see vendor-script.ts.
        const r = await fetchVerifyRun(s.script, {
          fetch: httpsFetch, run: bashStdin, say,
          ...(headless ? {} : { ask: (q: string) => ask.line(q) }),
        });
        if (!r.ran) { ok = false; say(r0.fail(r.message)); continue; }
        if (r.status !== 0) { ok = false; say(r0.fail(`${s.what} failed — see above`)); }
        continue;
      }
      const [bin, ...rest] = s.command;
      const status = runInteractive(bin!, rest, { pgm: "gov-work:cli:main", fn: "fix-step", meta: { step: s.what } });
      if (status !== 0) { ok = false; say(r0.fail(`${s.what} failed — see above`)); }
    }
    if (!ok) return false;

    // INSTALLED IS NOT RUNNABLE (#202). npm exiting 0 says a package was written to disk;
    // it says nothing about whether the command it claims to provide runs. An `ibm-bob`
    // install produced a `bob` with no shebang — thirty lines of shell errors, after three
    // ticks and a "Starting it in…". So the plan's own probe is re-run against the thing
    // the plan just created, and installed-but-not-runnable is reported as what it is.
    const version = plan.agent.cmd ? tryRun(plan.agent.cmd, ["--version"]) : undefined;
    if (plan.agent.cmd && version === undefined) {
      say("");
      say(r0.fail(`${plan.agent.tool} installed, but '${plan.agent.cmd}' does not run.`));
      say("    The install reported success, so this is the vendor's package, not your machine.");
      if (plan.agent.install?.url) say(`    Check ${plan.agent.install.url}, and tell gov-work what you find.`);
      return false;
    }
    // SAY WHAT IS TRUE, not that something happened: the version is the proof the probe just
    // gathered, and "Bob Shell 2.0.2 installed" is a claim a reader can check.
    say("");
    say(r0.ok(`${plan.agent.tool}${version ? ` ${version.trim().split("\n")[0]}` : ""} installed and runnable`));
    phase("agent-ready", "gov-work:cli:main", { agent: plan.agent.tool });   // the walk's step 5 ends (#276)
    // AND RUNNABLE AFTER GOV EXITS (#209). It ran a moment ago only because gov's own process
    // has its private Node directory on PATH. A plain login shell does not, and must not — that
    // directory is private so gov's Node never becomes the machine's Node. `install.sh` solved
    // this for `gov` with a two-line wrapper; the agent gets the same one, or the adopter gets
    // `bob: command not found` while reading the vendor's own advice to run `bob --resume`.
    if (plan.agent.cmd) {
      sayAll(linkOutcomeLines(linkAgentIntoPath(plan.agent.cmd), plan.agent.cmd, r0));
    }

    // SIGNING IN IS THE PART NOBODY CAN AUTOMATE. Even the account is theirs to
    // create — no vendor exposes signup as an API, and gov holds no credential.
    if (headless) {
      process.stdout.write("\n  No terminal here, so gov stopped before signing you in — nobody else can do\n" +
                           `  that step. On a machine with a terminal: ${plan.signIn ? plan.signIn.join(" ") : "sign in to " + plan.agent.tool}\n`);
      return true;
    }
    if (plan.signupUrl) {
      process.stdout.write(`\n  If you do not have an account yet: ${plan.signupUrl}\n`);
    }
    // A CHOICE, NAMED, THE WAY `gh` ASKS IT (#213).
    //
    //     How would you like to authenticate GitHub CLI?
    //     > Login with a web browser
    //       Paste an authentication token
    //
    // gov used to decide FOR the adopter: a login command was run without asking, and only an
    // agent with neither a login command nor `signsInItself` was offered a key. On a container
    // that meant handing the terminal to a tool that opened a browser nobody could reach, with
    // the one route that works never mentioned. Both routes are named now, for every agent
    // that has them, and nothing is inferred from the machine.
    const facts: SignInFacts = {
      tool: plan.agent.tool,
      loginCommand: plan.signIn,
      signsInItself: plan.agent.signsInItself ?? false,
      credentialEnv: plan.agent.credentialEnv ?? null,
      // gov has had this answer since #221 and was not using it here — see signInPrompt.
      desktop: desktopHint(),
    };
    const options = signInOptions(facts);
    // One real option means no question worth asking — offering a menu of one is theatre.
    let chosen: SignInMethod = options.length > 1 ? "skip" : options[0]!.method;
    if (options.length > 1) {
      for (const line of signInPrompt(facts, options)) process.stdout.write(`${line}\n`);
      // Bounded, and it re-asks rather than ending: the same rule as #192. A stream that
      // cannot answer falls through to skip, which is safe and reversible.
      for (let attempt = 0; attempt < 5; attempt++) {
        const answer = await ask.line(`  Choose [1-${options.length}]: `);
        const m = parseSignInChoice(answer, options);
        if (m) { chosen = m; break; }
        process.stdout.write(`  ✗ '${answer}' is not one of the choices.\n`);
      }
    }

    if (chosen === "login-command" && plan.signIn) {
      process.stdout.write(`\n  Signing you in — ${plan.signIn.join(" ")} takes over from here.\n\n`);
      const [bin, ...rest] = plan.signIn;
      runInteractive(bin!, rest, { pgm: "gov-work:cli:main", fn: "agent-sign-in", meta: { agent: plan.agent } });
      return true;
    }
    // TIER 2: GOV HANDLES THE KEY (#196 Q6, wired in #200, made unconditional in #213).
    if (chosen === "api-key") return await captureAgentKey(plan.agent, ask);

    // WHAT WAS SKIPPED IS THE AGENT'S ROUTE, NOT THE CHOICE JUST MADE. Reading `chosen` here
    // asked "did you pick the browser?" when the answer is always "no, I picked skip" — so an
    // agent that signs itself in was told it "cannot run until it has a key", which is exactly
    // the #208 conflation running the other way. The journey suite caught it on the first run.
    const primary = plan.signIn ? "login-command" : plan.agent.signsInItself ? "browser-at-start" : "none";
    for (const line of afterSkip(facts, primary)) process.stdout.write(`${line}\n`);
    if (plan.agent.credentialEnv) {
      if (plan.agent.signupUrl) process.stdout.write(`    get a key at   ${plan.agent.signupUrl}\n`);
      process.stdout.write(`    then:          export ${plan.agent.credentialEnv}=<your key>\n`);
      process.stdout.write(`    or re-run:     gov agent install ${plan.agent.id}   (it asks again)\n`);
    }
    // Skipping leaves an agent that can still authenticate itself USABLE, and one that cannot
    // NOT — the distinction #208 collapsed, in the other direction. Read from the agent's own
    // route for the same reason as above: `chosen` is "skip" by construction here.
    return primary !== "none";
  }

/**
 * Ask for an API key, write it where it belongs, and say honestly whether the agent can run.
 *
 * Returns whether the agent is USABLE NOW. That is the answer the caller needs: it was being told
 * "installed" and printing "ready", which are not the same claim about an agent with no credential.
 *
 * ENTER IS A REAL ANSWER. Someone who has not created an account yet is told exactly how to finish,
 * naming the variable and the verb — the alternative is the dead end this replaces.
 */
/**
 * LOAD A STORED KEY INTO THIS PROCESS'S ENVIRONMENT — for the agent gov is about to start (Policy Owner,
 * 2026-09-22: credentials are stored in, and loaded from, the preferences credentials file). Only when the
 * variable is not already set: a key the person exported themselves always wins. The value is never printed;
 * gov says only that it used the stored key, and where from. A store others can read is refused, not loaded.
 */
function loadStoredKey(agentId: string, tool: string, envVar: string, workRoot: string, login: string, out: NodeJS.WriteStream): boolean {
  if (!envVar || process.env[envVar] || !workRoot || !login) return false;
  const at = credentialsPathFor(expandHome(workRoot), login);
  let text: string;
  try {
    if (!storeIsPrivate(fsSync.statSync(at).mode, process.platform)) {
      out.write(`\n  ! gov will not load ${at} — other users on this machine can read it.\n    Fix with:  chmod 600 ${at}\n`);
      return false;
    }
    text = fsSync.readFileSync(at, "utf8");
  } catch { return false; }   // no store yet — the ordinary case, not an error
  const key = storedCredential(text, envVar, agentId);
  if (!key) return false;
  process.env[envVar] = key;
  out.write(`\n  ✓ Using the ${tool} key gov stored for you (${at}).\n`);
  return true;
}

async function captureAgentKey(agent: AgentCandidate, ask: AskFns): Promise<boolean> {
  const envVar = agent.credentialEnv;

  // NEVER ASSUME A BROWSER (#213, Policy Owner). This used to return here for an agent that
  // `signsInItself`, on the reasoning that the vendor handles authentication — true, and true
  // ONLY WHERE A BROWSER EXISTS. The flag describes the AGENT; whether its flow can complete
  // is a property of the agent × the MACHINE, and gov was checking one half.
  //
  // A real walk found the other half: on a container, Bob printed
  // `callback_uri=http://127.0.0.1:38701/bob-callback` and waited forever. That listener is on
  // the CONTAINER's loopback; the browser was on the host. Same address, different machines.
  // Containers, servers over SSH and CI boxes are most of the Linux gov will ever run on.
  //
  // AND GOV DOES NOT TRY TO DETECT IT. Every heuristic — $DISPLAY, xdg-open, $SSH_CONNECTION —
  // is wrong on some real machine, and being wrong here means silently withholding the only
  // way through. So the key is ALWAYS offered where the agent can take one; `signsInItself`
  // now changes the WORDING and the meaning of skipping, never whether the offer is made.
  if (!envVar) {
    // Nothing to offer, and saying so beats silence: the adopter is about to be handed to a
    // tool that may ask for a browser this machine does not have.
    process.stdout.write(`\n  ${agent.tool} signs in through its own client — gov has no key to store for it.\n`);
    process.stdout.write("  If it asks for a browser and this machine has none, sign in on one that does.\n");
    return true;
  }
  if (process.env[envVar]) {
    process.stdout.write(`\n  ${envVar} is already set — ${agent.tool} has what it needs.\n`);
    return true;
  }

  const me = tryRun("gh", ["api", "user", "--jq", ".login // empty"])?.trim() || "";
  rememberLogin(me || null);
  const r = prjResolveGov(createNodeEnv());
  const cfgText = r.ok && fsSync.existsSync(path.join(r.home, "org-config.yaml"))
    ? fsSync.readFileSync(path.join(r.home, "org-config.yaml"), "utf8") : null;
  const workRoot = cfgText ? loadOrgConfigText(cfgText).agentWorkRoot : "";
  // No work root and no login means nowhere to keep the backup — say so rather than inventing a path.
  const prefsDir = workRoot && me ? path.join(expandHome(workRoot), "preferences", me) : null;
  // A key already in the store is used, not asked for again (Policy Owner, 2026-09-22).
  if (loadStoredKey(agent.id, agent.tool, envVar, workRoot, me, process.stdout)) return true;
  // Verified per vendor or absent. A guessed config path fails at the worst moment, silently, and
  // the same caution is already recorded for the extension ids.
  const configPath = agent.credentialFile ? expandHome(agent.credentialFile) : null;

  if (configPath && prefsDir) {
    for (const line of credentialNotice(agent.id, configPath, prefsDir)) process.stdout.write(`${line}\n`);
  } else {
    // The person has ALREADY chosen "paste an API key" — this is the menu's api-key branch, its only caller.
    // No re-offer, no disclaimer; see apiKeyIntro.
    for (const line of apiKeyIntro(agent.tool, !!agent.signsInItself, envVar)) process.stdout.write(`${line}\n`);
  }

  const key = await ask.secret(`  Paste the ${envVar} (hidden), or press Enter to skip: `);
  if (!key) {
    // SKIPPING MEANS DIFFERENT THINGS, and reporting them the same way is how #208 happened in
    // reverse. An agent that signs itself in is READY — it will ask when it starts, and on a
    // machine with a browser that is the better route. An agent that has only a key is not.
    if (agent.signsInItself) {
      process.stdout.write(`\n  Nothing saved. ${agent.tool} will ask you to sign in when it starts.\n`);
      process.stdout.write("  If that turns out to need a browser this machine does not have:\n");
      if (agent.signupUrl) process.stdout.write(`    get a key at   ${agent.signupUrl}\n`);
      process.stdout.write(`    then:          export ${envVar}=<your key>\n`);
      process.stdout.write(`    or re-run:     gov agent install ${agent.id}   (it asks again)\n`);
      return true;
    }
    process.stdout.write(`\n  Nothing saved. ${agent.tool} is installed but cannot run yet.\n`);
    if (agent.signupUrl) process.stdout.write(`  Get a key:      ${agent.signupUrl}\n`);
    process.stdout.write(`  Then either:    export ${envVar}=<your key>\n`);
    process.stdout.write("  or re-run:      gov agent install " + agent.id + "   (it asks again)\n");
    return false;
  }

  // Merged into what the backup already holds — see planCredentialWrites.
  const existingBackup = prefsDir ? ((): string | null => { try { return fsSync.readFileSync(path.join(prefsDir, "credentials"), "utf8"); } catch { return null; } })() : null;
  const writes = planCredentialWrites(agent.id, key, configPath ?? "", prefsDir ?? "", envVar, existingBackup);
  let wrote = 0;
  for (const w of writes) {
    if (!w.path || w.path === "/credentials") continue;         // no destination for this half
    try {
      fsSync.mkdirSync(path.dirname(w.path), { recursive: true, mode: 0o700 });
      fsSync.writeFileSync(w.path, w.contents, { mode: w.mode });
      fsSync.chmodSync(w.path, w.mode);                          // an existing file keeps its old mode otherwise
      // WINDOWS HAS NO MODE BITS (plan 04 T11): an owner-only ACL instead, and SAID when it cannot be set.
      if (process.platform === "win32") {
        const acl = ownerOnlyAclArgv(w.path, process.env);
        if (!acl || !okProcess(acl[0]!, acl.slice(1), { pgm: "gov-work:cli:main", fn: "credential-acl" })) {
          process.stdout.write(`  ! could not limit ${w.path} to your account — other users of this PC may be able to read it.\n`);
        }
      }
      process.stdout.write(`  ✓ written: ${w.path}\n`);
      wrote++;
    } catch (e) {
      process.stdout.write(`  ✗ could not write ${w.path}: ${(e as Error)?.message ?? String(e)}\n`);
    }
  }
  if (!wrote) {
    process.stdout.write(`  Nothing could be written. Set it yourself:  export ${envVar}=<your key>\n`);
    return false;
  }
  // AND GIVE IT TO THE AGENT GOV IS ABOUT TO LAUNCH.
  //
  // Without this the key was collected, stored, and then withheld from the only process that
  // needed it: gov spawns the agent with the environment it inherited, which never had the
  // variable. An adopter pasted a key, watched gov write it, and was handed Bob's browser
  // sign-in a second later — because as far as Bob could tell, no key existed.
  //
  // Set on THIS process only. Nothing is written to a shell profile: gov does not get to
  // change what a person's terminal carries after it exits (#211 is that lesson), and every
  // agent gov launches is a child of this process.
  process.env[envVar] = key;
  // The line below is about the adopter's OWN shell afterwards, which is a different thing
  // from the child gov starts — and only worth saying where the agent reads no config file.
  if (!configPath) process.stdout.write(`  For this shell too:  export ${envVar}=<your key>\n`);
  return true;
}

/**
 * Give an agent installed beside gov's private Node a way to be found afterwards (#209).
 *
 * The same wrapper `install.sh` writes for `gov`, for the same reason: a symlink would be
 * found and then fail with `env: 'node': No such file or directory`, because Node lives in the
 * directory the wrapper exists to add. Found but unrunnable is worse than not found.
 *
 * RETURNS AN OUTCOME, NOT A NULL — because three very different things used to come back as
 * the same nothing, and the adopter saw the same nothing for all three:
 *
 *   not-ours          the binary is not beside gov's Node; a vendor put it somewhere already
 *                     on PATH, so there is genuinely nothing to do and nothing to say
 *   nowhere-to-link   `~/.local/bin` is not on PATH, so a wrapper there is a file nobody
 *                     finds — the agent will NOT be runnable once gov exits
 *   wrapper-failed    the wrapper was written and could not run, so it was removed
 *
 * The last two have a consequence the adopter meets minutes later; the first has none. This
 * function's own comment used to say that telling them apart was impossible from the screen,
 * "which is how #209's guard no-opped the fix without anyone being able to tell which branch
 * had been taken" — and then it returned `null` for all three anyway. On debian:stable-slim
 * and ubuntu:24.04, where `~/.local/bin` is not on PATH, that produced `✓ Bob Shell 2.0.2
 * installed and runnable` followed by `bob: command not found`, with the only record a `warn`
 * in a log nobody had switched on.
 *
 * Resolved 2026-09-11 with option (b) of the two on the table: gov does NOT start editing shell
 * profiles (POL/#211 — gov does not change what a person's terminal carries after it exits),
 * it SAYS what is true. The caller turns each outcome into the right line.
 *
 * PROVED, NOT ANNOUNCED. If the wrapper cannot run, it is removed and nothing is claimed —
 * `install.sh` does exactly this, and it is the reason gov's own link is trustworthy.
 */
export type LinkOutcome =
  /** A wrapper exists in `dir` and ran; the command works after gov exits. */
  | { readonly kind: "linked"; readonly dir: string }
  /** Not beside gov's Node — already reachable by whatever put it there. Say nothing. */
  | { readonly kind: "not-ours" }
  /** `dir` is not on PATH, so nothing was written. `nodeBin` is where the binary actually is. */
  | { readonly kind: "nowhere-to-link"; readonly dir: string; readonly nodeBin: string }
  /** A wrapper was written in `dir`, did not run, and was removed. */
  | { readonly kind: "wrapper-failed"; readonly dir: string; readonly nodeBin: string };

/**
 * What to tell the adopter about an agent gov installed but cannot put on their PATH.
 *
 * Kept separate from the writing so it can be tested without a filesystem, and so the wording
 * lives next to the outcome it explains rather than inside an `if` in a 400-line flow.
 * Returns no lines for the two outcomes that need none.
 */
export function linkOutcomeLines(o: LinkOutcome, cmd: string, r: Reporter): readonly string[] {
  if (o.kind === "linked") {
    return [r.ok(`linked into ${o.dir}, so \`${cmd}\` works after gov exits`)];
  }
  if (o.kind === "not-ours") return [];   // a vendor put it on PATH; nothing happened, nothing owed

  // WRAPPED AT 80 COLUMNS, BY HAND. The paths in here are long enough that one sentence per
  // line runs past 100 characters, and a warning that wraps mid-word in the terminal it is
  // meant to be read in is a warning that gets skipped. The same lesson as the bullet
  // indicator that wrapped and repeated itself thirty times.
  const head = [
    r.warn(`\`${cmd}\` will not be on your PATH after gov exits.`),
    `    It is installed and working, in gov's own Node directory:`,
    `      ${o.nodeBin}`,
    "    That directory is deliberately private, so gov's Node never becomes",
    "    your machine's Node — which is why the command needs a shortcut.",
    "",
  ];
  // THE REMEDY DIFFERS, so it cannot be one shared block. `nowhere-to-link` is the adopter's
  // PATH and they can fix it; `wrapper-failed` is gov's shortcut failing to run, which they
  // cannot fix and should not be asked to. Telling someone to add a directory that is already
  // on their PATH — as a shared block did — is advice that cannot work.
  const remedy = o.kind === "nowhere-to-link"
    ? [
        `    gov did not add a shortcut in ${o.dir},`,
        "    because that directory is not on your PATH. Either:",
        "",
        `      · add ${o.dir} to your PATH and run this install`,
        "        again — gov will add the shortcut next time",
        `      · or run it by its full path: ${path.join(o.nodeBin, cmd)}`,
      ]
    : [
        `    gov wrote a shortcut in ${o.dir} and it did not run,`,
        "    so gov removed it rather than leave you a command that is found",
        "    and then fails. This one is gov's to fix, not yours.",
        "",
        `      · run it by its full path: ${path.join(o.nodeBin, cmd)}`,
        "      · and please report it — a shortcut that will not run is a bug",
      ];
  return [...head, ...remedy];
}

function linkAgentIntoPath(cmd: string): LinkOutcome {
  const nodeBin = path.dirname(process.execPath);
  // WINDOWS (plan 04 T11): a `<agent>.cmd` in gov's own bin directory — the one directory the MSI put on the user
  // PATH (GOV_BIN_DIR, set by the launcher) — proved with `--version` before anything is claimed, as below.
  if (process.platform === "win32") {
    const isFile = (p: string): boolean => { try { return fsSync.statSync(p).isFile(); } catch { return false; } };
    const wp = windowsLinkPlan({ cmd, nodeBin, env: process.env, isFile });
    if (wp.kind !== "write") {
      log(wp.kind === "not-ours" ? "debug" : "warn", `no wrapper written (${wp.kind})`, "gov-work:cli:main", "linkAgentIntoPath", { cmd, nodeBin });
      return wp;
    }
    try {
      fsSync.mkdirSync(wp.dir, { recursive: true });
      fsSync.writeFileSync(wp.shim, wp.content, "utf8");
      if (tryRun(wp.shim, ["--version"]) === undefined) {
        fsSync.rmSync(wp.shim, { force: true });
        return { kind: "wrapper-failed", dir: wp.dir, nodeBin };
      }
      return { kind: "linked", dir: wp.dir };
    } catch { return { kind: "wrapper-failed", dir: wp.dir, nodeBin }; }
  }
  const target = path.join(nodeBin, cmd);
  // BOTH REFUSALS, NAMED. This function returns null for two entirely different reasons and the
  // adopter sees the same nothing either way — which is how #209's guard no-opped the fix
  // without anyone being able to tell from the screen which branch had been taken.
  if (!fsSync.existsSync(target)) {
    log("debug", "no wrapper written: the command is not beside gov's node",
      "gov-work:cli:main", "linkAgentIntoPath", { cmd, nodeBin });
    return { kind: "not-ours" };                                     // installed elsewhere; not ours to link
  }
  const pathDirs = (process.env.PATH ?? "").split(path.delimiter);
  // THE WRONG PATH WAS BEING ASKED. This used to skip the wrapper when `nodeBin` was already
  // on PATH — "already reachable without help" — reading gov's OWN process environment. But
  // `install.sh` does `export PATH="$NODE_DIR/bin:$PATH"` before running gov, so that is
  // ALWAYS true during an install, and the wrapper was never written. The adopter's shell,
  // started before any of this, has no such entry, and answered `bob: command not found`
  // seconds after Bob printed `bob --resume`. The whole point of #209, no-opped by its guard.
  //
  // gov's PATH is the login shell's PATH plus whatever the installer added to it. So a
  // directory's presence is evidence about the adopter's shell only for entries gov did not
  // add — which `~/.local/bin` is, and `nodeBin` is exactly not. A redundant wrapper costs
  // nothing; a missing one costs the thing this function exists for.
  const dir = path.join(os.homedir(), ".local", "bin");
  if (!pathDirs.includes(dir)) {
    // WARN, not debug: this one has a consequence the adopter will meet later, when the agent
    // gov just installed is not on their PATH after gov exits. It should be in the log of a
    // run nobody thought to switch anything on for.
    log("warn", "no wrapper written: ~/.local/bin is not on PATH, so the agent will not be found after gov exits",
      "gov-work:cli:main", "linkAgentIntoPath", { cmd, dir });
    // AND NOW IT IS SAID ON SCREEN TOO. A warn in the log was the whole of the record for the
    // adopter's most likely next surprise; the caller prints this one.
    return { kind: "nowhere-to-link", dir, nodeBin };                // a file nobody would find
  }
  const shim = path.join(dir, cmd);
  try {
    fsSync.mkdirSync(dir, { recursive: true });
    fsSync.writeFileSync(shim,
      `#!/bin/sh\n# written by gov — see #209\nPATH="${nodeBin}:$PATH"; export PATH\nexec "${target}" "$@"\n`,
      { mode: 0o755 });
    fsSync.chmodSync(shim, 0o755);
    if (tryRun(shim, ["--version"]) === undefined) {
      fsSync.rmSync(shim, { force: true });
      return { kind: "wrapper-failed", dir, nodeBin };
    }
    return { kind: "linked", dir };
  } catch { return { kind: "wrapper-failed", dir, nodeBin }; }
}

/** `~/x` → `<home>/x`. Paths in org-config and the catalog are written for humans. */
function expandHome(p: string): string {
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}




/**
 * An asker for code paths that read rather than ask — `myProjects` and friends.
 *
 * It THROWS. Returning "" would be the fallback this whole change removes: a question that
 * looks answered. If this is ever reached, something is asking from a place that has no
 * terminal, and a stack trace is the useful answer.
 */
/** `work.agent.ask` for the work flow: `always` (the default) lists every approved agent; `never` picks silently. */
function agentAskFromPreferences(prefs: Preferences): { agentAsk: "always" | "never" } {
  return { agentAsk: stringPref(prefs, "work.agent.ask") === "never" ? "never" : "always" };
}

const neverAsks: AskFns = {
  line: () => { throw new Error("asked a question from a read-only path"); },
  secret: () => { throw new Error("asked for a secret from a read-only path"); },
};

/**
 * What an agent does on its FIRST run that gov should warn about, because gov is about to hand
 * over the terminal and cannot help once it has.
 *
 * These are the vendor's screens, not gov's, and gov must not pretend otherwise — but watching
 * someone press Enter for eighteen seconds at a prompt that wanted `y` is a cost gov can remove
 * with two lines. Only add an entry that has been SEEN on a real machine; a guess here is worse
 * than silence, because it teaches a keystroke that may not exist.
 */
function firstRunNote(agent: string): readonly string[] | null {
  if (agent === "ibm-bob") {
    // WHAT A WALK ACTUALLY SAW. The first version of this note said Enter "opens the licence in
    // a viewer", read off Bob's own wording. It does not — on a machine with no desktop Enter
    // does nothing observable at all, which is worse than the note described and is the whole
    // reason someone sits there pressing it. Say only what was seen.
    // THE TRUST QUESTION COMES FIRST, and the walk (PRJ-121 #11) met it unwarned. It is the person's security
    // decision, so gov explains it and does NOT pass `--trust`. "Trust folder" is enough: the governing files
    // are snapshotted INTO the project (governance-snapshot.ts), so nothing the protocol reads is outside it.
    return [
      "On first run IBM Bob asks \"Do you trust this folder?\" — your decision; gov does not answer it for you.",
      "  1. Trust folder (this project) is all the session needs: the governing files are copied into it.",
      "  Use ↑/↓ and Enter to choose. \"Don't trust\" stops Bob running the commands it suggests.",
      "Then it shows its licence screen. Press `y` to accept.",
      "Enter appears to do nothing there — it is not the key that continues.",
    ];
  }
  return null;
}

/**
 * Hold the screen until the person is ready, so the prompt above survives the agent's UI.
 *
 * Returns immediately when there is no terminal: a non-interactive run has nobody to wait for,
 * and blocking there would turn a scripted `gov work` into a hang.
 */
async function pauseBeforeLaunch(agent: string): Promise<void> {
  if (!process.stdin.isTTY) return;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    await new Promise<void>((resolve) => rl.question(askLine(`  Press Enter to start ${agent}… `), () => resolve()));
  } finally {
    rl.close();
  }
}

/**
 * A first-run gate the adopter has just read, and the offer to clear it here.
 *
 * IBM Bob will not accept a first message until its licence is accepted:
 *
 *     Error: A license agreement is required. Please accept the license terms before proceeding.
 *     Launch Bob Shell in interactive mode or view license with `bob --show-license`
 *
 * gov was launching with `-p`, which is a mode that can never show that screen — while printing
 * "On first run IBM Bob shows its licence screen. Press `y` to accept", so the advice and the
 * action disagreed. A walk on 2026-09-13 ended there.
 *
 * WHY GOV DOES NOT JUST PASS `--accept-license`. Accepting a vendor's licence is a legal act by
 * a person. A tool that performs it silently on their behalf is the category of thing this
 * framework exists to prevent — and driving the prompt with a pty, which gov's own test harness
 * could do, is the same act laundered through automation.
 *
 * WHY NOT A SECOND TERMINAL, which is the obvious shape. A container has no terminal emulator
 * at all — no xterm, no gnome-terminal — and the container walk is exactly where this bites. gov
 * does not need one: it is a foreground process that already owns the adopter's terminal, so it
 * hands that over, waits, and takes it back.
 *
 * WHY NO PER-AGENT FLAG, AND NO READING THE ERROR. gov reacts to the observable fact — the agent
 * exited non-zero almost immediately — and says nothing about the cause, because the adopter has
 * just read the cause on their own screen. That keeps this general to any agent with a first-run
 * gate, and keeps gov from asserting a diagnosis it did not make.
 */
const IMMEDIATE_EXIT_MS = 15_000;

/** `Continue [Y/n] : ` on the controlling terminal. Enter means yes, matching install.sh. */
async function askYes(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;         // nobody to ask; do not assume consent
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const a = await new Promise<string>((resolve) => rl.question(askLine(`  ${question} [Y/n] : `), resolve));
    return !/^n(o)?$/i.test(a.trim());
  } finally {
    rl.close();
  }
}

/** The template every governance repo is created from. */
const TEMPLATE_REPO = "svayam-opensource/governed-agentic-dev-framework";

/**
 * `gov setup <org>/<repo>` — create the repo, clone it, and hand back the clone for the normal setup
 * flow to configure (#159).
 *
 * Returns the cloned path, or an exit code when it refused.
 *
 * NOTHING REMOTE HAPPENS UNTIL PREFLIGHT PASSES. `gh` cannot delete a repository without `delete_repo`,
 * which a normal `gh auth login` does not grant, so a half-made repo in someone's org is not recoverable
 * by this tool. The org slug is asked first because it is what decides where the clone goes (contract R9)
 * — there is no point creating anything before we know that.
 */
async function runCreateWorkspace(rawTarget: string, flags: Record<string, string | boolean>, preAnswers?: SetupPreAnswers): Promise<{ home: string; slug: string } | number> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const ask = (q: string, def: string): Promise<string> =>
    new Promise((res) => rl.question(askLine(def ? `  ${q} [${def}]: ` : `  ${q}: `), (a) => res(a.trim() || def)));
  const quietGh = (args: readonly string[]): string | null => {
    try { return runProcess("gh", [...args], { pgm: "gov-work:cli:main" }).trim(); }
    catch { return null; }                        // a 404 while the template copies is EXPECTED, not news
  };
  const io: CreateIo = {
    gh: quietGh,
    home: os.homedir(),
    exists: (p) => fsSync.existsSync(p),
    print: (l) => process.stdout.write(`${l}\n`),
  };
  try {
    const parsedTarget = parseTarget(rawTarget);
    // Asked before anything is created, because the slug decides the location (R9). Defaulted from the
    // GitHub org so the common case is one keypress.
    const defaultSlug = (parsedTarget?.org ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase();
    // Named for what it DECIDES. Asking "Org slug" here and again in the setup flow read as the same
    // question twice; this one chooses the governance home's location, the later one is the org-config
    // value (pre-filled from this answer). #159 finding 1a.
    // ALREADY ANSWERED (Q2) when the org interview ran — see setup/interview.ts. Asking
    // here as well is the same defect #159 finding 1a fixed downstream: one fact, two
    // prompts, nothing reconciling a disagreement between them.
    const slug = preAnswers?.orgSlug
      ? preAnswers.orgSlug
      : parsedTarget
        ? await ask(
            "A 2-6 character uppercase token for your organization. Choose it carefully — it is used\n" +
            `  throughout, including the workspace folder where all governance files live (~/.gov/<slug>)`,
            defaultSlug,
          )
        : defaultSlug;

    const pathFlag = typeof flags["path"] === "string" ? (flags["path"] as string) : undefined;
    const pre = createPreflight(io, rawTarget, slug, pathFlag);
    if (!pre.ok) {
      // WHICH ARM REFUSED. `explainFailure` writes prose for the adopter; the log records the
      // discriminant, so a report of "it just stopped" can be answered without a re-run. This
      // is the last gate before anything is created, and the one most often reached blind.
      log("warn", "preflight refused — nothing was created", "gov-work:setup:create", "preflight",
        { target: rawTarget, slug, reason: pre.failure });
      for (const line of explainFailure(pre.failure)) process.stderr.write(`${line}\n`);
      return 1;
    }
    for (const w of pre.warnings) process.stdout.write(`  ⚠ ${w.detail}\n`);

    const { target, govRepo } = pre;
    const full = `${target.org}/${target.repo}`;

    // RETRY PATH (#159 finding 2). A failed run leaves a repo behind that `gh` cannot delete, and a
    // stale clone at the derived path. Archive the clone — never destroy it — and adopt the remote only
    // when it could only have come from a failed run of this command.
    if (fsSync.existsSync(govRepo)) {
      const verdict = canAdoptExisting(io, target);
      if (!verdict.adopt) {
        process.stderr.write(`gov setup: ${govRepo} already exists, and ${full} is not safe to reuse — ${verdict.detail}.\n`);
        process.stderr.write(verdict.why === "not-ours"
          ? "  refusing rather than overwriting someone's repository. Choose another name, or --path <dir>.\n"
          : "  refusing rather than guessing. Check your access, then re-run.\n");
        return 1;
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const archive = archivePathFor(io.home, slug, stamp);
      fsSync.mkdirSync(path.dirname(archive), { recursive: true });
      fsSync.renameSync(govRepo, archive);
      process.stdout.write(`  archived the previous attempt → ${archive}\n`);
      process.stdout.write(`  adopting the existing ${full} (${verdict.why})\n`);
    } else {
      process.stdout.write(`  creating ${full} from ${TEMPLATE_REPO} (private)…\n`);
      if (tryRun("gh", ["repo", "create", full, "--template", TEMPLATE_REPO, "--private"]) === undefined) {
        process.stderr.write(`gov setup: creating ${full} failed. Nothing was cloned.\n`);
        return 1;
      }
    }
    // The template copy is asynchronous — cloning too early yields an EMPTY repo and a setup that
    // configures nothing while appearing to succeed (#159 manual test, finding 1c).
    if (!waitForTemplateContent(io, target, 10, (ms) => { const end = Date.now() + ms; while (Date.now() < end) { /* block */ } })) {
      process.stderr.write(`gov setup: ${full} was created, but GitHub has not finished copying the template.\n`);
      process.stderr.write(`  it still exists — re-run 'gov setup ${full}' in a moment to resume.\n`);
      return 1;
    }
    fsSync.mkdirSync(path.dirname(govRepo), { recursive: true });
    process.stdout.write(`  cloning to ${govRepo}…\n`);
    // F160: gh's reason is shown and the clone is tried once more — a dropped connection was the cause the
    // adopter could not see. The repo EXISTS now and cannot be deleted back, so the resume path is named too.
    const cloned = cloneGovRepo({
      runClone: (repo, dest) => runResult("gh", ["repo", "clone", repo, dest], { pgm: "gov-work:cli:main", fn: "setupClone", meta: { repo } }),
      rmDir: (dir) => fsSync.rmSync(dir, { recursive: true, force: true }),
      note: (line) => process.stdout.write(`${line}\n`),
    }, full, govRepo);
    if (cloned.kind === "failed") {
      for (const line of cloneFailedLines(full, cloned.reason)) process.stderr.write(`${line}\n`);
      return 1;
    }
    return { home: govRepo, slug };
  } finally {
    rl.close();
  }
}

/**
 * `gov setup --ref <commit|tag|branch>` / `--from <dir>` (F21) — the same overrides `gov upgrade` takes, for the
 * content setup seeds (and the old-layout upgrade it runs first). Both need a value; both together is ambiguous.
 */
export function setupContentFlags(flags: Readonly<Record<string, string | boolean>>): { flags: { from?: string; ref?: string }; argv: string[] } | { error: string } {
  for (const f of ["ref", "from"]) {
    if (f in flags && typeof flags[f] !== "string") return { error: `--${f} needs a value (--ref <commit|tag|branch>, --from <dir>)` };
  }
  const ref = flagStr(flags, "ref");
  const fromRaw = flagStr(flags, "from");
  if (ref !== undefined && fromRaw !== undefined) return { error: "pass --ref or --from, not both" };
  const from = fromRaw !== undefined ? path.resolve(expandTilde(fromRaw)) : undefined;
  return {
    flags: { ...(ref !== undefined ? { ref } : {}), ...(from !== undefined ? { from } : {}) },
    argv: [...(ref !== undefined ? ["--ref", ref] : []), ...(from !== undefined ? ["--from", from] : [])],
  };
}

/**
 * `gov setup` — the interactive workspace BOOTSTRAP (port of setup.sh). Async
 * (readline prompts), so bin.ts routes it here instead of through resolution.
 * Runs in cwd (the cloned framework repo), before any resolution.
 */
export async function runSetupCommand(
  argv: readonly string[],
  now: string = new Date().toISOString(),
  cwd: string = process.cwd(),
  /** Answers already collected by the org interview — nothing here is asked again. */
  pre?: SetupPreAnswers,
): Promise<number> {
  const parsed = parseArgv(argv);
  const nonInteractiveFlag = !("error" in parsed) && "non-interactive" in parsed.flags;
  const fs = createNodeFs();
  let createdHome: string | null = null;
  let templateRemovedFromCreate: string[] = [];
  // The MANIFEST of the content setup SEEDED — what the new repo is meant to contain. Never the template copy's own
  // publish/content/MANIFEST.yaml: that is the template's default branch, which can be OLDER than this gov, and judging
  // "stray" root entries by it deleted the framework/ and policies/ the seed had just written (svm-geneva walk,
  // 2026-10-07 — tests could not see it, because there the template and this gov are the same tree).
  let seededManifestText = "";   // framework root entries the clean slate removed (reported below)
  let createdSlug: string | null = null;

  // ONE VERB, THE ARGUMENT DECIDES (#159). A positional `<org>/<repo>` means CREATE; its absence means
  // configure the workspace we are in, exactly as before. `--non-interactive` never creates, whatever
  // the cwd — creation must never be inferred from location, so a CI re-run cannot make a repository.
  const positional = "error" in parsed ? [] : parsed.positionals;
  // THE JOINER'S MACHINE PATH (PRJ-121 intent 05, Item 4, ruling Q5): `--join <github_org>/<repo>` clones that org's
  // governance repo to ~/.gov/<slug>/gov_repo, registers and activates it — the interactive B path, asking nothing.
  if (!("error" in parsed) && flagBool(parsed.flags, "join")) {
    const target = flagStr(parsed.flags, "join") ?? positional[0];
    if (!target || (typeof parsed.flags["join"] === "string" && positional.length > 0)) {
      process.stderr.write("gov setup --join: name exactly one <github_org>/<repo> — e.g. gov setup --join acme/acme-gov\n");
      return 2;
    }
    return (await runFirstRunIfNeeded(now, target)) ?? 0;
  }
  const setupContent = setupContentFlags("error" in parsed ? {} : parsed.flags);
  if ("error" in setupContent) {
    process.stderr.write(`gov setup: ${setupContent.error}\n`);
    return 2;
  }
  if (positional.length > 0 && !nonInteractiveFlag) {
    // THE SEED IS THE CONTENT THIS GOV CARRIES (Policy Owner, 2026-10-07, option B): its bundle, or a source
    // checkout's own publish/content — or, deliberately, `--ref`/`--from` (F21), checked against this build. Chosen
    // BEFORE the repository exists, so a refusal creates nothing.
    const seedContent = selectSetupContent(cliBuildIdentity(), setupContent.flags, (template, ref) => {
      process.stderr.write(`fetching content from ${template}@${ref} …\n`);
      return fetchTemplateContent(template, ref);
    }, { verb: "setup", line: `gov setup ${positional[0]}` });
    if (!seedContent.ok) {
      for (const l of seedContent.lines) process.stderr.write(`${l}\n`);
      process.stderr.write("  Nothing was created.\n");
      return 1;
    }
    try {
    const created = await runCreateWorkspace(positional[0], "error" in parsed ? {} : parsed.flags, pre);
    if (typeof created === "number") return created;
    cwd = created.home;                             // continue into the normal flow, inside the new clone
    createdHome = created.home;
    // The template copy brings the framework's OWN agent/ and knowledge/. Adopter content is GENERATED
    // from publish/, so drop the inherited copies and seed from the manifest before setup configures
    // anything (#159 finding 6c, publish-folder model). Seeding here also means a brand-new workspace is
    // never "behind the CLI" — the CLI that created it did the seeding.
    // CLEAN SLATE, then seed (PRJ-121, 2026-09-22 — see cleanSlateEntries). The template copy is the whole
    // framework repo; everything but `.git` and the seed source goes, so a framework file can reach the adopter
    // only by being in the manifest. This replaced two hand-kept lists that had gone stale.
    const templateRemoved = cleanSlateEntries(fsSync.readdirSync(created.home));
    for (const e of templateRemoved) fsSync.rmSync(path.join(created.home, e), { recursive: true, force: true });
    templateRemovedFromCreate = templateRemoved;
    seededManifestText = fsSync.readFileSync(path.join(seedContent.contentDir, "MANIFEST.yaml"), "utf8");
    const seed = runUpgradeSync(seedContent.contentDir, created.home, { apply: true, seed: true });
    if (seed.code !== 0) {
      for (const l of seed.lines) process.stderr.write(`${l}\n`);
      process.stderr.write(`gov setup: could not seed the content this gov was built with. The repo exists — re-run to resume.\n`);
      return 1;
    }
    // THE ORGANIZATION'S AGENT POLICY, WRITTEN BEFORE THE COMMIT (#196).
    //
    // This used to be written by `approveAgents` in bootstrap.ts, AFTER `createWorkspace`
    // returned — which is after the `git add -A && git commit && git push` at the end of this
    // function. So the adopter answered the question, the file changed in the working tree, and
    // the change was never committed and never pushed.
    //
    // A walk proved it: svm-geneva-gov's llm-governance.md on `main` has NO approved_agents
    // fence, and the joiner who cloned it was told "your organization has not approved any
    // agents yet, so these are the framework's defaults" — the exact fallback #196 exists to
    // remove, reintroduced by an ordering mistake rather than by a decision.
    //
    // Q3 collects the answer before anything is created, so it is available here, which is the
    // only place that is both after the seed and before the commit.
    // The org's authorized agents are recorded AFTER the workspace is configured — further down, just before
    // the commit. Writing them here put them in a file the configure step then rewrote: gov said "recorded"
    // and the list was not there (caught by journey 30, 2026-09-23).
    // #159 finding 1a — the slug was asked BEFORE creating (it decides the location), then asked again
    // by the setup flow, with a blank default. One fact, one question: carry the answer forward.
    createdSlug = created.slug;
    } finally { seedContent.cleanup(); }
  }

  if (tryRun("git", ["-C", cwd, "rev-parse", "--git-dir"]) === undefined) {
    process.stderr.write("gov setup: not a git repository — clone your governance repo first, or create one with `gov setup <org>/<repo>`.\n");
    return 1;
  }
  const originUrl = tryRun("git", ["-C", cwd, "remote", "get-url", "origin"]) ?? "";
  // F17: what was already changed before setup touched anything — so setup lands only what IT changed.
  // Untrimmed: porcelain's first column is significant (" M file").
  const statusBefore = createdHome === null ? runResult("git", ["-C", cwd, "status", "--porcelain", "-uall"], { pgm: "gov-work:cli:main", fn: "setup-land" }).stdout : "";
  const existingText = fs.readFile(path.join(cwd, "org-config.yaml"));
  // ONE INTERFACE PER QUESTION, as first run does (#186): the agents question may hand the terminal to the shared
  // picker (F158), and a readline held across that would be a second reader of the same keys (#213).
  const ask = (q: string, def: string): Promise<string> =>
    new Promise((res) => {
      const one = readline.createInterface({ input: process.stdin, output: process.stderr });
      one.question(def ? `  ${q} [${def}]: ` : `  ${q}: `, (a) => { one.close(); res(a.trim() || def); });
    });
  {
    const rc = await runSetup(
      {
        fs,
        cwd,
        originUrl,
        ghUser: tryRun("gh", ["api", "user", "--jq", ".login"]) ?? null,
        gitEmail: tryRun("git", ["-C", cwd, "config", "user.email"]) ?? null,
        today: now.slice(0, 10),
        existing: { ...(existingText ? readExistingOrgConfig(existingText, fs.readFile(path.join(cwd, GOVERNANCE_PATH))) : {}), ...(pre ?? {}), ...(createdSlug ? { orgSlug: createdSlug } : {}) },
        interviewed: pre !== undefined,
        prompt: ask,
        print: (l) => process.stdout.write(`${l}\n`),
        terminal: processTerminal(),
        // ADOPTION WALK #4 + #14: on a repo setup cannot write (the old layout), the same `gov upgrade --apply` a
        // person would type, on THIS repository — run before the first question, never after an answer.
        upgradeFirst: () => main(["upgrade", "--apply", "--gov-home", cwd, ...setupContent.argv], now),
        setOriginRemote: (url) => {
          try {
            runProcess("git", ["-C", cwd, "remote", "set-url", "origin", url], { pgm: "gov-work:cli:main" });
          } catch {
            try {
              runProcess("git", ["-C", cwd, "remote", "add", "origin", url], { pgm: "gov-work:cli:main" });
            } catch {
              /* leave remote as-is */
            }
          }
        },
      },
      !nonInteractiveFlag && process.stdin.isTTY,
    );

    // REGISTER WHAT WE JUST CREATED. Registration used to happen only in the first-run flow, which is
    // skipped when an active org already exists — so `gov setup <org>/<repo>` produced a configured
    // workspace the registry had never heard of. Every governance read resolves through the registry
    // (workspace-resolution contract R2), so an unregistered workspace only works from inside its own
    // directory: exactly the location-dependence this command exists to remove, and the README promises
    // is gone.
    if (createdHome !== null && rc === 0) {
      const env = createNodeEnv();
      const deps = { store: createNodeRegistryStore(), govConfigAt: (p: string) => env.govConfigAt(p), diagnoseConfigAt: (p: string) => env.diagnoseConfigAt!(p) };
      const cfg = env.govConfigAt(createdHome);
      const manifest: ManifestLine[] = [{ what: "Created", detail: `${createdHome} (from the framework template)` }];
      let activeNote = "";
      if (cfg) {
        const priorActive = deps.store.readActiveOrg();
        const added = orgAdd(deps, cfg.org, createdHome);
        if (!added.ok) {
          process.stdout.write(`  ⚠ could not register the workspace: ${added.message}\n     fix with: gov org add ${cfg.org} --home ${createdHome}\n`);
        } else if (priorActive === null || priorActive === cfg.org) {
          // Nothing to displace — activating is unambiguous.
          const used = orgUse(deps, cfg.org);
          process.stdout.write(used.ok ? `  registered ${cfg.org} → ${createdHome} (active)\n` : `  ⚠ ${used.message}\n`);
        } else {
          // DO NOT HIJACK. Creating a workspace for one org silently switched the active org and broke
          // resolution in the workspace the user was standing in (#159 manual test, finding 5).
          activeNote = `active org left as '${priorActive}' — switch when you want it:  gov org use ${cfg.org}`;
        }
        manifest.push({ what: "Registered", detail: `${cfg.org} → ${createdHome}${activeNote ? "" : " (active)"}` });
        // YOUR PREFERENCES FILE, at the moment the org becomes yours (Policy Owner, 2026-09-22: "created by the
        // install / org creation process"). It arrives with gov's defaults, so nothing must be decided now; the
        // person is simply told it exists, which is how they learn there is one place to change these things.
        const madePrefs = loadPreferences();
        if (madePrefs.file) manifest.push({ what: "Preferences", detail: `${madePrefs.file} (gov's defaults — \`gov preferences\`)` });
      }

      // PRUNE publisher scaffolding (6c), then COMMIT AND PUSH (6b) — neither is an optional decision the
      // adopter should be asked to make, and leaving them undone is what made the runbook five steps.
      manifest.push({ what: "Seeded", detail: `agent/ knowledge/ from publish/content (framework working copies removed)` });

      // SWEEP the seeded tree. publish/ is never touched — it is the copy source, and the framework
      // replaces it on upgrade. Leftovers are reported, not tolerated: a policy the adopter opens and
      // finds <ORG_NAME> in is the first impression this whole change exists to fix.
      const cfgText = fsSync.readFileSync(path.join(createdHome, "org-config.yaml"), "utf8");
      const govPath = path.join(createdHome, GOVERNANCE_PATH);
      const govText = fsSync.existsSync(govPath) ? fsSync.readFileSync(govPath, "utf8") : null;
      // From the FILES, not from parseOrgConfig: that interface carries only the keys gov-work reads, so the owner
      // handles and the effective date had no values and survived into the adopter's policy documents (#193). Since
      // the org-config split the governance values come from policies/governance.yaml (setupTokenValues).
      const values = setupTokenValues(cfgText, govText, now.slice(0, 10));
      const leftovers = new Map<string, string>();     // token → first file it survived in
      let swept = 0;
      const sweepDir = (dir: string): void => {
        for (const e of fsSync.readdirSync(dir, { withFileTypes: true })) {
          const f = path.join(dir, e.name);
          if (e.isDirectory()) { sweepDir(f); continue; }
          if (!/\.(md|ya?ml|json|txt)$/i.test(e.name)) continue;
          const before = fsSync.readFileSync(f, "utf8");
          const after = substituteTokens(before, values);
          if (after !== before) { fsSync.writeFileSync(f, after, "utf8"); swept++; }
          for (const l of leftoverTokens(after)) {
            if (PER_PROJECT_TOKENS.has(l)) continue;   // resolved by `gov seed`; expected here
            if (!leftovers.has(l)) leftovers.set(l, path.relative(createdHome, f));
          }
        }
      };
      // SWEEP THE SUBSTITUTED DIRS, AND THE ROOT FILES TOO (Decision 7, 2026-09-14).
      //
      // This covered `INHERITED_DIRS` only — `agent/` and `knowledge/` — so nothing at the repo
      // ROOT was ever substituted. The consequence was not cosmetic: shipped CODEOWNERS reached
      // every adopter with seven unresolved tokens (`<POLICY_OWNER_GITHUB>`,
      // `<LEGAL_OWNER_GITHUB>`, …). GitHub cannot resolve those as users or teams, so NO
      // CODEOWNERS RULE APPLIED, and `governance/policies/` was unprotected in every adopter
      // repo — while the policy itself said changes there require the Policy Owner's approval.
      //
      // The same gap left `<ORG_NAME>` literal in the mirrored harness files, so every agent
      // read "Agent operating protocol — <ORG_NAME>" and was told to consult
      // `<WORKSPACE_REPO>/org-config.yaml` verbatim.
      //
      // Root FILES only, never a recursive root sweep: `publish/` must stay untouched — it is
      // the copy source — and the directories are handled just above.
      // `policies/` too: the org's seed-once documents carry org tokens — and the role list's handles
      // (policies/common/authorized-representatives.md §4) are filled from the answers setup just wrote.
      const SWEEP_DIRS = [...INHERITED_DIRS, "governance", "policies"];
      for (const d of SWEEP_DIRS) { const dir = path.join(createdHome, d); if (fsSync.existsSync(dir)) sweepDir(dir); }
      for (const e of fsSync.readdirSync(createdHome, { withFileTypes: true })) {
        if (e.isDirectory()) continue;
        if (!/\.(md|ya?ml|json|txt)$/i.test(e.name) && e.name !== "CODEOWNERS") continue;
        const f = path.join(createdHome, e.name);
        const before = fsSync.readFileSync(f, "utf8");
        const after = substituteTokens(before, values);
        if (after !== before) { fsSync.writeFileSync(f, after, "utf8"); swept++; }
        for (const l of leftoverTokens(after)) {
          if (PER_PROJECT_TOKENS.has(l)) continue;
          if (!leftovers.has(l)) leftovers.set(l, path.relative(createdHome, e.name));
        }
      }
      manifest.push({ what: "Swept", detail: `${swept} file(s) — org tokens resolved in ${SWEEP_DIRS.join("/ ")}/ and the root files (publish/ untouched)` });

      // CODEOWNERS, GENERATED (Decision 13, 2026-09-14) — see src/config/codeowners.ts. The Policy and Check
      // Owners come from policies/governance.yaml; every other role from the role list the sweep above just filled
      // in (policies/common/authorized-representatives.md).
      const roleListFile = path.join(createdHome, ROLE_LIST_PATH);
      const orgRoles = resolveRoles(fsSync.existsSync(roleListFile) ? fsSync.readFileSync(roleListFile, "utf8") : null);
      const owners = renderCodeowners(frameworkOwners(readGovernance(createdHome)), orgRoles.roles);
      if (owners === null) {
        process.stderr.write(`gov setup: ${GOVERNANCE_PATH} names no Policy Owner (policy_owner.github), so CODEOWNERS\n`);
        process.stderr.write("  cannot be generated and nothing would route to an approver. Set it, then re-run.\n");
        return 1;
      }
      const leftInOwners = unresolvedTokens(owners.text);
      if (leftInOwners.length) {
        // Decision 8: a generated file with an unresolved handle fails as silently as a shipped
        // one, so it is caught here rather than discovered on GitHub.
        process.stderr.write(`gov setup: generated CODEOWNERS still carries ${leftInOwners.join(", ")} — refusing to write it.\n`);
        return 1;
      }
      fsSync.writeFileSync(path.join(createdHome, "CODEOWNERS"), owners.text, "utf8");
      manifest.push({
        what: "Generated",
        detail: [
          owners.vacant.length
            ? `CODEOWNERS — Policy Owner on ${POLICY_OWNER_PATHS.length} path(s); no holder yet for ${owners.vacant.join(", ")} (the Policy Owner approves their folders)`
            : `CODEOWNERS — every role held`,
          ...(owners.escalated.length ? [`vacant, so the Policy Owner approves instead: ${owners.escalated.join(", ")}`] : []),
        ].join("; "),
      });
      // Name the file. "Unresolved: <FOO>" tells you a token survived; it does not
      // tell you where to look, which is the only part that lets anyone act.
      if (leftovers.size) {
        manifest.push({
          what: "⚠ Tokens",
          detail: `unresolved: ${[...leftovers].map(([t2, f]) => `${t2} (${f})`).join(", ")} — tell gov-work; these should not reach an adopter`,
        });
      }
      // ONLY WHAT THE MANIFEST PRODUCED IS COMMITTED — `publish/`, the seed's source, included in what goes.
      // This used to print "unexpected directories kept: … — tell gov-work" and keep them: svm-geneva-gov
      // got the framework's site/ and 436 files of publish/ that way.
      const manifestText = seededManifestText;
      const stray = manifestText ? strayRootEntries(fsSync.readdirSync(createdHome), manifestText) : [];
      for (const e of stray) fsSync.rmSync(path.join(createdHome, e), { recursive: true, force: true });
      const dropped = [...new Set([...templateRemovedFromCreate, ...stray])].sort();
      if (dropped.length) manifest.push({ what: "Removed", detail: `the framework's own files from the template copy: ${dropped.join(" ")}` });

      const git = (...a: string[]): boolean => okProcess("git", ["-C", createdHome, ...a], { pgm: "gov-work:cli:main" });
      // THE ORG'S AUTHORIZED AGENTS, in policies/governance.yaml, once the file is FINAL (Policy Owner, 2026-09-23;
      // governance.yaml since the org-config split). This is the last point before the commit, which is what makes it
      // the right one: the configure step has written governance.yaml, and nothing else will.
      //
      // `agents: []` IS AN ANSWER AND MUST BE WRITTEN (Policy Owner, 2026-09-28). This read
      // `pre?.agents?.length`, so an organization that chose "none" at Q3 had its decision
      // silently dropped: the key never appeared, `readAuthorizedAgents` said "unset", and every
      // joiner was governed by gov's own list — which is precisely the unowned state the question
      // exists to remove, reached by answering it. `withAuthorizedAgents` writes
      // `authorized_agents: none` for an empty list, so the decision survives the commit.
      if (pre?.agents) {
        const cfgPath = path.join(createdHome, GOVERNANCE_PATH);
        const before = fsSync.existsSync(cfgPath) ? fsSync.readFileSync(cfgPath, "utf8") : null;
        const after = before === null ? null : withAuthorizedAgents(before, pre.agents);
        if (after === null) {
          // LOUD: a silent failure here is a governance hole — every joiner would fall back to gov's own list
          // and nobody would know the org's choice had not been recorded.
          process.stderr.write(`gov setup: could not record the authorized agents in ${GOVERNANCE_PATH}.\n`);
          process.stderr.write("  The repo exists. Add them with `gov agent approve <id>` before inviting anyone.\n");
        } else {
          fsSync.writeFileSync(cfgPath, after, "utf8");
          manifest.push({
            what: "Agents",
            detail: pre.agents.length
              ? `recorded ${pre.agents.length} authorized agent(s) in ${GOVERNANCE_PATH}`
              : `recorded \`authorized_agents: none\` in ${GOVERNANCE_PATH} — this organization runs no AI agents`,
          });
        }
      }

      // ── COMPILE THE POLICIES INTO THE HARNESS, BEFORE THE COMMIT (design §7, PRJ-121, 2026-09-28) ─────────
      //
      // THE ADOPTER'S FIRST COPY. Everything above this line put the organization's policy documents on disk;
      // this is what turns the rule stores into the nine files every approved agent actually reads, plus the rule map. An
      // adopter must never have to know `gov rules build` exists for their own policy to reach their agents —
      // and until this ran here, they did: the verb was implemented and called by nothing.
      //
      // HERE AND NOT EARLIER. The token sweep above resolves `<ORG_NAME>` and the rest inside `framework/
      // policies/` and `policies/`; compiling before it would render `<ORG_NAME>` verbatim into all nine files,
      // which is the exact defect Decision 7 fixed for the mirrored harness. HERE AND NOT LATER: the next lines
      // commit and push, and generated files that miss that commit are generated files nobody has.
      //
      // FROM THE WORKING TREE, deliberately. The seeded policies are not on any branch yet — a default-branch
      // read would compile the template's own un-substituted documents instead, and the adopter's first harness
      // would be rendered from text that is not their policy. See `rules-lifecycle.ts` for the full account.
      //
      // NO MARKER at setup: there is no running session to invalidate, and a workspace whose first `gov task`
      // refuses would read as gov being broken on first contact.
      const compiled = buildRulesAt({ fs }, { home: createdHome, defaultBranch: "", workingTree: true }, "setup");
      manifest.push({
        what: compiled.skipped ? "Rules" : compiled.failed ? "⚠ Rules" : "Compiled",
        detail: compiled.skipped
          ? "no rule store to render — your agents read the session protocol only, until the framework's rules are installed"
          : compiled.failed
            ? `the harness was NOT rendered from your rules — every agent would read the framework's shipped copy. ${compiled.lines.join(" ").trim()}`
            : `the nine agent files + the rule map, from the rule stores (rules ${compiled.hash})`,
      });

      // ── THE CHECKS, IN THE SETUP COMMIT (F136 G2, ruling Q42 C) ──────────────────────────────────────────────
      //
      // The approval check and the rules' checks go into THIS commit, on every plan and either posture, so the first
      // pull request — the practice change — shows a check waiting for someone else's approval. Not a later push: a
      // direct push of the workflows would itself be a commit no pull request carried. landed-by-pr exempts exactly
      // this commit (SETUP_COMMIT_SUBJECT, on the repository's root — rules/checks/gh-actions.ts).
      {
        const cfgNow = loadOrgConfigText(cfgText);
        const govNow = readGovernance(createdHome);
        const cliVersion = readCliVersion();
        const wf = firstRunWorkflows(fsTree(createdHome), {
          home: createdHome, defaultBranch: cfgNow.defaultBranch || "main", defaultCodeBranch: cfgNow.defaultCodeBranch,
          githubOrg: cfgNow.githubOrg, workspaceRepo: cfgNow.workspaceRepo, posture: govNow.posture.posture,
          runner: govNow.ci, ...(cliVersion === "?" ? {} : { govVersion: cliVersion }),
        });
        if (wf.ok) {
          for (const f of wf.files) fs.writeFile(path.join(createdHome, ...f.path.split("/")), f.text);
          manifest.push({ what: "Checks", detail: `${wf.files.map((f) => f.path).join(", ")} — the approval check and the rules' checks, from the first commit` });
        } else {
          manifest.push({ what: "⚠ Checks", detail: `not installed — ${wf.reason}. Pull requests will show no approval check until \`gov check install\` and \`gov repo protect apply\` land them by pull request.` });
        }
      }

      git("add", "-A");
      const committed = git("commit", "-m", SETUP_COMMIT_SUBJECT);
      // FETCH BEFORE THE FIRST PUSH, NEVER FORCE (gadf#180). A remote that moved while setup ran stops here with
      // the pull hint; the bare push it replaced failed and told the adopter to run the same push again.
      const push = committed
        ? firstPush((a) => runResult("git", a, { pgm: "gov-work:cli:main", fn: "setup-first-push" }), createdHome)
        : null;
      manifest.push({
        what: push?.kind === "remote-moved" ? "⚠ Committed" : "Committed",
        detail: !committed ? "nothing to commit"
          : push?.kind === "pushed" ? "and pushed to the default branch"
          : `locally only — ${push?.message ?? "push failed, run: git push"}`,
      });
      const remoteMoved = push?.kind === "remote-moved";

      // F239 (2026-12-11): from the first-run interview this is step 9's sub-steps — only what needs the person's
      // attention (a ⚠ line) and where it was pushed; the full manifest and its "Next:" block are `gov setup`'s own.
      const manifestLines = pre
        // Kept: every ⚠, and what earlier rulings require setup to SAY — the preferences file it made (2026-09-22), what it
        // removed from the template, the agent decision and the checks it recorded, CODEOWNERS, the commit. Dropped: the
        // lines the ✓s after it repeat (Created, Registered) and the plumbing (Seeded, Swept, Compiled).
        ? manifest.filter((m) => !["Created", "Registered", "Seeded", "Swept", "Compiled"].includes(m.what)).map((m) => `  \u2192 ${m.what.replace(/^\u26a0 /, "\u26a0 ").toLowerCase()} ${m.detail}`)
        : renderManifest(manifest, [
          "framework/ — the framework's, replaced on upgrade   ·   policies/ — yours",
          "agent/session-protocol.md                          — what your agents read at session start",
          "gov                                                — the interactive front door",
          ...(activeNote ? [activeNote] : []),
        ]);
      for (const line of manifestLines) process.stdout.write(`${line}\n`);
      // STOP, rather than close as though the org were set up: its configuration exists only in this clone.
      if (remoteMoved) {
        process.stderr.write(`gov setup: nothing was pushed — ${REMOTE_MOVED_HINT}.\n`);
        process.stderr.write(`  Your commit is kept in ${createdHome}; gov never force-pushes over someone else's commits.\n`);
        return 1;
      }

      // ── HARD POSTURE ONLY: THE PLATFORM STOPS A MERGE (F136 G2, Q42 C) ──────────────────────────────────────
      // The workflows are on the default branch now, so `gov repo protect apply` — the same path a person types — can
      // make them required. Under soft, nothing (spec §11.1). Where the platform refuses (a private repository on
      // GitHub Free), its own message says so with the ways forward, and the adoption carries on.
      const protectHome = createdHome;
      await protectAtFirstRun(
        { pushed: push?.kind === "pushed", posture: readPosture(fs.readFile(govPath)) },
        () => main(["repo", "protect", "apply", "--gov-home", protectHome], now),
        (l) => process.stdout.write(`${l}\n`),
      );

      // THE CLOSING BLOCK moved (F239, 2026-12-11): the first-run run ends with its own greeting (closingLines), which
      // names the workspace; the "Thank you … final configuration" block repeated it. The phase marker stays.
      if (pre) {
        const [pOrg] = (positional[0] ?? "/").split("/");
        phase("adopt-done", "gov-work:cli:main", { org: pOrg ?? null });     // "what now exists": the walk's step 4 ends (#276)
      }
    }
    // CONFIGURE-IN-PLACE ENDS WITH ITS CHANGES LANDED THE GOVERNED WAY (F17 + F20). CODEOWNERS follows the owners setup
    // just wrote, in the same change; then a branch and a pull request — never the default branch with uncommitted
    // governance changes and no word about them.
    if (createdHome === null && rc === 0) {
      for (const line of finishInPlace(cwd)) process.stdout.write(`${line}\n`);
      const written = loadOrgConfigText(fs.readFile(path.join(cwd, "org-config.yaml")) ?? "");
      const landed = await landSetupChanges({
        git: (args) => { const r = runResult("git", ["-C", cwd, ...args], { pgm: "gov-work:cli:main", fn: "setup-land" }); return r.status === 0 ? r.stdout : null; },
        gh: (args) => { const r = runResult("gh", [...args], { pgm: "gov-work:cli:main", fn: "setup-land", cwd }); return r.status === 0 ? r.stdout : null; },
        print: (l) => process.stdout.write(`${l}\n`),
        ...(!nonInteractiveFlag && process.stdin.isTTY ? { prompt: ask } : {}),
      }, {
        defaultBranch: written.defaultBranch || "main",
        today: now.slice(0, 10),
        before: statusBefore,
        setupPaths: ["org-config.yaml", GOVERNANCE_PATH, "CODEOWNERS", ROLE_LIST_PATH],
      });
      if (landed !== 0) return landed;
    }
    // From the first-run interview the greeting carries this as a note (F239); `gov setup` typed by hand still says it.
    if (rc === 0 && !pre) process.stdout.write("\nNext: run `gov app setup` so checks in your code repos can read the governance rules.\n");
    return rc;
  }
}

/**
 * FIRST RUN — the real environment behind {@link runFirstRun}. Returns null when an org is already
 * registered and active, which is the overwhelmingly common case and costs two file reads.
 *
 * Everything interesting lives in bootstrap.ts, which knows nothing about git, disks or terminals. This
 * function is the part that cannot be unit-tested, so it is kept to plumbing with no decisions in it.
 */
export async function runFirstRunIfNeeded(
  now: string = new Date().toISOString(),
  /** `gov setup --join <github_org>/<repo>`: join THAT org without a terminal, whatever is registered (Q5). */
  joinTarget?: string,
): Promise<number | null> {
  const store = createNodeRegistryStore();
  const homes = store.readHomes();
  const facts = {
    orgs: homes.map((h) => h.org),
    active: store.readActiveOrg(),
    interactive: process.stdin.isTTY === true,
  };
  // The common path: decided from the registry alone, before a readline interface is opened.
  if (joinTarget === undefined && facts.active && facts.orgs.includes(facts.active)) return null;
  if (joinTarget === undefined && facts.orgs.length === 1) return null;

  const env = createNodeEnv();

  /**
   * ONE QUESTION, ONE INTERFACE (#186).
   *
   * A single readline held for the whole flow kept being closed under its own
   * users: `gov setup` opens and closes one of its own, and every question asked
   * after that died with ERR_USE_AFTER_CLOSE — the starter project's, then the
   * approved-agents one, on the last steps of an otherwise complete adoption. Twice
   * the same crash, in the same place, from the same shared handle.
   *
   * Two readlines on one stdin also double the echo, which is what turned "Rakesh"
   * into "RRaakkeesshh". Both faults are the same fact: a terminal has one owner at
   * a time, and holding a handle across code that hands the terminal away is a bet
   * on nobody else needing it.
   *
   * So the handle lasts exactly as long as the question. Slightly more work per
   * prompt; no shared lifetime to get wrong.
   */
  const ask = (q: string, def: string): Promise<string> =>
    new Promise((res) => {
      const one = readline.createInterface({ input: process.stdin, output: process.stderr });
      one.question(def ? `  ${q}[${def}] ` : `  ${q}`, (a) => { one.close(); res(a.trim() || def); });
    });

  const identityAt = (repoDir: string): OrgIdentity | null => {
    const cfg = env.govConfigAt(repoDir);
    if (!cfg) return null;
    const text = fsSync.readFileSync(path.join(repoDir, "org-config.yaml"), "utf8");
    const slug = loadOrgConfigText(text).orgSlug;
    return slug ? { org: cfg.org, orgSlug: slug } : null;
  };
  const io: FirstRunIo = {
    facts,
    color: stderrColor(),
    homeDir: os.homedir(),
    prompt: ask,
    print: (l) => process.stderr.write(`${l}\n`),
    tempDir: () => fsSync.mkdtempSync(path.join(os.tmpdir(), "gov-firstrun-")),
    clone: (url, dest) => { runProcess("git", ["clone", url, dest], { pgm: "gov-work:cli:main", fn: "clone", meta: { dest } }); },
    // For a repo GOV found (#197). `gh` resolves the protocol and carries the token, so a private
    // governance repo clones on a machine whose only credential is `gh auth login` — the same call
    // `gov setup` makes for the repo it creates.
    cloneRepo: (nameWithOwner, dest) => { runProcess("gh", ["repo", "clone", nameWithOwner, dest], { pgm: "gov-work:cli:main", fn: "cloneRepo", meta: { repo: nameWithOwner } }); },
    // Asked before the adopter's remaining questions, so a joiner is never made to answer them
    // (#197). Unverified is NOT "clear": it reports exactly that, and the flow says nothing.
    probeGovernance: (org) => {
      const probeIo: CreateIo = {
        gh: (args) => { try { return runProcess("gh", [...args], { pgm: "gov-work:cli:main" }).trim(); } catch { return null; } },
        home: os.homedir(),
        exists: (p) => fsSync.existsSync(p),
        print: () => { /* the caller does the talking */ },
      };
      const found = findExistingGovernanceRepo(probeIo, org);
      return { repos: found.repos, verified: found.verified };
    },
    readIdentity: identityAt,
    exists: (d) => fsSync.existsSync(d),
    place: (from, to) => placeDir(from, to),
    discard: (d) => { try { fsSync.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } },
    found: async (repoDir) => (await runSetupCommand([], now, repoDir)) === 0 ? identityAt(repoDir) : null,
    setupMilestone: async () => { await advanceSetup({ print: (l) => process.stderr.write(`${l}\n`), clientVersion: readCliVersion(), create: true }); },
    // The adopter path is exactly `gov setup <org>/<repo>` — the same code, reached
    // from the first-run question instead of from a command the newcomer had to
    // already know the name of.
    finalStatus: (role) => {
      const r = prjResolveGov(createNodeEnv());
      const policyPath = r.ok ? path.join(r.home, GOVERNANCE_PATH) : null;
      const policy = policyPath && fsSync.existsSync(policyPath) ? fsSync.readFileSync(policyPath, "utf8") : null;
      const cfgText = r.ok && fsSync.existsSync(path.join(r.home, "org-config.yaml"))
        ? fsSync.readFileSync(path.join(r.home, "org-config.yaml"), "utf8") : null;
      const c = cfgText ? loadOrgConfigText(cfgText) : null;
      const gitCfg2 = (k: string): string | null => tryRun("git", ["config", "--global", "--get", k]) ?? null;
      return finalStatus(checklist({
        gitPresent: tryRun("git", ["--version"]) !== undefined,
        ghPresent: tryRun("gh", ["--version"]) !== undefined,
        ghAuthenticated: okProcess("gh", [...GH_SIGNED_IN_ARGS], { pgm: "gov-work:cli:main" }),
        ghScopesOk: true,
        gitIdentityOk: Boolean(gitCfg2("user.name") && gitCfg2("user.email")),
        workspaceResolves: r.ok,
        orgActive: createNodeEnv().readActiveOrg(),
        workspacePath: r.ok ? r.home : null,
        orgSlug: c?.orgSlug ?? null,
        // PASSED, not assumed (#197). Hardcoding "adopter" showed a joiner the founding steps —
        // "create the governance repository", "choose which agents this org allows" — against their
        // own name, as things they had failed to do rather than things not theirs to do.
        role,
        approvedAgents: (parseAuthorizedAgents(policy) ?? []).map((a) => a.id),
        // ANSWERED IS THE QUESTION, not "answered with at least one" — `none` ticks 8b too.
        agentsChosen: readAuthorizedAgents(policy).kind !== "unset",
      }), stdoutColor());
    },
    // F239 (2026-12-11): the closing greeting replaces finalStatus and the next-steps blocks.
    closing: (role) => {
      const r = prjResolveGov(createNodeEnv());
      const text = r.ok && fsSync.existsSync(path.join(r.home, "org-config.yaml"))
        ? fsSync.readFileSync(path.join(r.home, "org-config.yaml"), "utf8") : null;
      const c = text ? loadOrgConfigText(text) : null;
      const slug = (c?.orgSlug ?? "").toLowerCase();
      return closingLines({ role, orgName: c?.orgName ?? null, workspacePath: r.ok ? r.home : null, projectsPath: slug ? `~/.gov/${slug}/projects` : null }, stdoutColor());
    },
    adopterNextSteps: () => {
      const r = prjResolveGov(createNodeEnv());
      if (!r.ok) return [];
      const text = fsSync.existsSync(path.join(r.home, "org-config.yaml"))
        ? fsSync.readFileSync(path.join(r.home, "org-config.yaml"), "utf8") : null;
      if (!text) return [];
      const c = loadOrgConfigText(text);
      return adopterNextSteps({ orgSlug: c.orgSlug, githubOrg: c.githubOrg, workspaceRepo: c.workspaceRepo, workspacePath: r.home }, stderrColor());
    },
    joinerNextSteps: (currency) => {
      const r = prjResolveGov(createNodeEnv());
      if (!r.ok) return [];
      const text = fsSync.existsSync(path.join(r.home, "org-config.yaml"))
        ? fsSync.readFileSync(path.join(r.home, "org-config.yaml"), "utf8") : null;
      if (!text) return [];
      const c = loadOrgConfigText(text);
      // F15: only the paths this repository has, and no "start working" when it cannot be started in.
      return joinerNextSteps({ orgSlug: c.orgSlug, githubOrg: c.githubOrg, workspaceRepo: c.workspaceRepo, workspacePath: r.home }, stderrColor(), {
        exists: (rel) => fsSync.existsSync(path.join(r.home, rel)),
        ...(currency ? { canStartWork: currency.canStartWork } : {}),
      });
    },
    // F15: the cloned repository against this gov — its layout and its content VERSION.
    frameworkCurrency: (home) => assessFrameworkCurrency(
      (rel) => fsSync.existsSync(path.join(home, rel)),
      fsSync.existsSync(path.join(home, "VERSION")) ? fsSync.readFileSync(path.join(home, "VERSION"), "utf8") : null,
      readCliVersion(),
    ),
    policyOwner: (home) => {
      const read = (rel: string): string | null => (fsSync.existsSync(path.join(home, rel)) ? fsSync.readFileSync(path.join(home, rel), "utf8") : null);
      return policyOwnerFacts(read(GOVERNANCE_PATH), read("org-config.yaml"), tryRun("gh", ["api", "user", "--jq", ".login"]) ?? null);
    },
    // The same `gov upgrade --pr` the Policy Owner would type, on the repository just cloned.
    openUpgradePr: (home) => main(["upgrade", "--pr", "--gov-home", home], now),
    // The list is recorded inside `createWorkspace` (see #196 above), which is the only place
    // both after the content seed and before the commit. This says the environment CAN record
    // one, which is what decides whether Q3 (the agents) is asked; it is not a second writer.
    recordsApprovals: true,
    // THE PICKER MAY BORROW THE TERMINAL (F158): `ask` above holds no readline between questions, so nothing else
    // is reading stdin while Q3 draws. The picker still decides for itself whether arrows can run here.
    terminal: processTerminal(),
    // THE NAMES THE INTERVIEW NO LONGER ASKS (F158): GitHub's display name for the organization — or, for a personal
    // account, the user's. Empty or unreadable means "unknown", and the interview uses the login.
    orgDisplayName: (org) => {
      const asOrg = tryRun("gh", ["api", `orgs/${org}`, "--jq", ".name"]);
      if (asOrg !== undefined) return asOrg.trim() || null;
      return tryRun("gh", ["api", `users/${org}`, "--jq", ".name"])?.trim() || null;
    },
    // MAY `gov_repo` BE CREATED HERE? (F158.) Called only once the probe found no governance repository in the org,
    // so a `gov_repo` that exists is not one. It may still be a failed earlier run of setup, which setup adopts
    // (#159, canAdoptExisting); anything else is refused — never written over, never renamed around.
    checkRepoName: (org, repo) => {
      const found = tryRun("gh", ["api", `repos/${org}/${repo}`, "--jq", ".full_name"])?.trim() ?? "";
      if (found.toLowerCase() !== `${org}/${repo}`.toLowerCase()) return null;           // not there: create it
      const probeIo: CreateIo = {
        gh: (args) => { try { return runProcess("gh", [...args], { pgm: "gov-work:cli:main" }).trim(); } catch { return null; } },
        home: os.homedir(),
        exists: (p) => fsSync.existsSync(p),
        print: () => { /* the interview does the talking */ },
      };
      const verdict = canAdoptExisting(probeIo, { org, repo });
      if (verdict.adopt) return null;                                                   // a failed run of setup: setup adopts it
      return [
        `${org}/${repo} already exists and is not a governance repository (${verdict.detail}).`,
        `gov names every new organization's governance repository '${repo}', so it will not create one here, and it`,
        "will not write over that repository. Rename or remove it on GitHub, then re-run `gov` —",
        `or choose another name yourself:  gov setup ${org}/<repo-name>`,
      ];
    },
    // THE PRACTICE PROJECT, MADE WITHOUT A QUESTION (F136, Q27 B). Adopter path only — bootstrap never calls this for a
    // joiner. The same board + anchor + `gov seed` as `gov project "<name>" --seed`, through the same ports, with the
    // `practice` label on the anchor (Q39 A) and one task issue for the title-page change (Q29 A / Q30 A).
    createStarterProject: async () => {
      const r = prjResolveGov(createNodeEnv());
      if (!r.ok) return ["  (no workspace resolved yet — skipping the practice project)"];
      const text = fsSync.existsSync(path.join(r.home, "org-config.yaml"))
        ? fsSync.readFileSync(path.join(r.home, "org-config.yaml"), "utf8") : null;
      if (!text) return ["  (no workspace resolved yet — skipping the practice project)"];
      const c = loadOrgConfigText(text);
      const projects = createGhProjects((args) => runProcess("gh", args, { pgm: "gov-work:cli:main" }));
      const governanceText = fsSync.existsSync(path.join(r.home, GOVERNANCE_PATH)) ? fsSync.readFileSync(path.join(r.home, GOVERNANCE_PATH), "utf8") : null;
      const outcome = await ensurePracticeProject({
        tracker: pickAdapter(builtInProviders, "workTracker", c.adapters.workTracker),
        vcs: pickAdapter(builtInProviders, "vcs", c.adapters.vcs),
        owner: c.githubOrg,
        govRepo: { owner: c.githubOrg, name: c.workspaceRepo },
        defaultCodeBranch: c.defaultCodeBranch,
        listBoards: (owner) => { const b = projects.listBoards(owner); return projects.lastFailure?.() ? null : b; },
        // `gov seed` from inside the new workspace — the same call `gov project --seed` makes.
        seed: (boardUrl) => main(["seed", boardUrl, "--gov-home", r.home], now),
      }, c.orgName, practiceEnforcement(
        readPosture(governanceText).posture,
        // What GitHub says protects the default branch now — after setup's `gov repo protect apply` under hard (Q42 C).
        ((): ProtectionFacts | null => {
          const out = tryRun("gh", ["api", `repos/${c.githubOrg}/${c.workspaceRepo}/branches/${c.defaultBranch || "main"}/protection`]);
          return out === undefined ? null : parseProtection(out);
        })(),
      // Q44 A: the second person setup named (the Check Owner, when not the Policy Owner) — the task names them.
      ), practiceCheckOwner(governanceText));
      return ["", `Your practice project — "${PRACTICE_BOARD_TITLE}":`, ...practiceSummary(outcome)];
    },
    // THE LAST STEP, DONE RATHER THAN DESCRIBED (#203). The same code path as
    // `gov` -> 1. Work -> pick the review project, reached from the question that
    // replaces those three lines. Matched by slug rather than by a board number
    // captured earlier: the starter project may also have been created on a previous
    // run, and the slug is what `deriveProjectIdentity` produces from its title either way.
    reviewNow: async (role) => {
      const who = tryRun("gh", ["api", "user", "--jq", ".login"]) ?? null;
      const workDeps = buildWorkDeps(who);
      if (!workDeps) return null;
      // An ADOPTER has exactly one thing to review and gov made it, so it is named. A JOINER's
      // project is whichever they are assigned — nobody but them can pick it — so they get the
      // picker, which is step 3 of the instructions this question replaces.
      const slug = practiceSlug();                               // the title is org-independent
      // Its own readline: `ask` above holds one only for the length of a question, and the
      // work flow needs the terminal for the whole session.
      const rl2 = readline.createInterface({ input: process.stdin, output: process.stderr });
      const ask2 = (q: string): Promise<string> => new Promise((res) => rl2.question(q, res));
      try {
        return await runWorkFlow(
          { ...workDeps, prompt: ask2, print: (l) => process.stderr.write(`${l}\n`), color: stderrColor(), ask: askFns(rl2, ask2) },
          { ...(role === "adopter" ? { projectPattern: slug } : {}), interactive: true, ...agentAskFromPreferences(loadPreferences().prefs) },
        );
      } finally { rl2.close(); }
    },
    // No handle to close before delegating: `ask` holds one only for the length of a
    // question, so `gov setup` finds the terminal free and leaves it free.
    createWorkspace: (target, pre) => runSetupCommand(["setup", target], now, undefined, pre),
    // WHAT GITHUB ALREADY KNOWS. `user/orgs` needs the `read:org` scope, so an empty answer
    // means "gov cannot see", never "you belong to none" — both interviews treat it that way.
    listMyOrgs: () => {
      const out = tryRun("gh", ["api", "user/orgs", "--jq", ".[].login"]);
      return out ? out.split("\n").map((l) => l.trim()).filter(Boolean) : [];
    },
    // The interview's defaults. `originUrl` is empty on purpose: on the adopter path
    // nothing is cloned yet, so github_org/workspace_repo come from the answers (Q3/Q4)
    // rather than from a remote that does not exist.
    deriveOrgDefaults: (partial) => deriveOrgConfig(partial, {
      originUrl: "",
      ghUser: tryRun("gh", ["api", "user", "--jq", ".login"]) ?? null,
      gitEmail: tryRun("git", ["config", "user.email"]) ?? null,
      today: now.slice(0, 10),
    }),
    register: (org, home) => {
      const deps = { store, govConfigAt: (p: string) => env.govConfigAt(p), diagnoseConfigAt: (p: string) => env.diagnoseConfigAt!(p) };
      const added = orgAdd(deps, org, home);
      if (!added.ok) return { ok: false, message: added.message };
      const used = orgUse(deps, org);
      return used.ok ? { ok: true } : { ok: false, message: used.message };
    },
    activate: (org) => {
      const used = orgUse({ store, govConfigAt: (p: string) => env.govConfigAt(p), diagnoseConfigAt: (p: string) => env.diagnoseConfigAt!(p) }, org);
      return used.ok ? { ok: true } : { ok: false, message: used.message };
    },
  };
  return joinTarget === undefined ? await runFirstRun(io) : await joinNamed(io, joinTarget);
}

/** Read the CLI's own version from its package.json. Walks up from this module
 *  so it resolves in both the built layout (lib/esm/cli) and src-via-tsx. */
export function readCliVersion(): string {
  const fs = createNodeFs();
  let dir = fileURLToPath(new URL(".", import.meta.url));
  for (let i = 0; i < 6; i++) {
    const raw = fs.readFile(path.join(dir, "package.json"));
    if (raw) {
      try {
        const pkg = JSON.parse(raw) as { name?: string; version?: string };
        if (pkg.name === PACKAGE_NAME && pkg.version) return pkg.version;
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "?";
}

/**
 * THIS gov's build identity (maintain/build-identity.ts): the package root found by walking up from this module,
 * read as a build when running from `lib/`, as a source checkout when running from `src/` (tsx).
 */
export function cliBuildIdentity(): BuildIdentity | null {
  const moduleDir = fileURLToPath(new URL(".", import.meta.url));
  const fs = createNodeFs();
  for (let dir = moduleDir, i = 0; i < 6; i++) {
    const raw = fs.readFile(path.join(dir, "package.json"));
    try { if (raw && (JSON.parse(raw) as { name?: string }).name === PACKAGE_NAME) return readBuildIdentity(dir, { built: !moduleDir.includes(`${path.sep}src${path.sep}`) }); }
    catch { /* not ours — keep walking */ }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Gather the best-effort banner context for the interactive menu (all optional). */
export async function gatherMenuContext(): Promise<MenuContext> {
  const fs = createNodeFs();
  const env = createNodeEnv();
  const cliVersion = readCliVersion();
  let orgName: string | undefined;
  let githubOrg: string | undefined;
  let branch: string | undefined;
  let agentWorkRoot: string | undefined;
  let mode: "project" | "governed" | "none" = "none";
  const resolve = prjResolveGov(env);
  if (resolve.ok) {
    mode = "governed";
    const cfg = fs.readFile(path.join(resolve.home, "org-config.yaml"));
    if (cfg) {
      const c = loadOrgConfigText(cfg);
      orgName = c.orgName || undefined;
      githubOrg = c.githubOrg || undefined;
      branch = c.defaultBranch || undefined;
      agentWorkRoot = c.agentWorkRoot || undefined;
    }
    branch = tryRun("git", ["-C", resolve.home, "rev-parse", "--abbrev-ref", "HEAD"]) ?? branch;
  }
  // PROJECT context = cwd is inside a project dir under agent_work_root.
  let project: string | undefined;
  if (agentWorkRoot && process.cwd().startsWith(agentWorkRoot + path.sep)) {
    const seg = path.relative(agentWorkRoot, process.cwd()).split(path.sep)[0];
    if (seg) { mode = "project"; project = seg; }
  }
  const user = tryRun("gh", ["api", "user", "--jq", ".login"]) ?? tryRun("git", ["config", "user.email"]) ?? undefined;
  rememberLogin(tryRun("gh", ["api", "user", "--jq", ".login // empty"])?.trim() || null);
  let workspaceCount: number | undefined;
  try {
    workspaceCount = createNodeRegistryStore().readHomes().length;
  } catch {
    /* omit */
  }
  return { orgName, githubOrg, branch, user, workspaceCount, cliVersion, mode, project };
}

/**
 * The guided Work flow's operational deps — ONE construction, used by the menu and by `gov work`.
 *
 * Built twice, they drift: the menu would launch an agent one way and the verb another, and the difference
 * would show up as "it works from the menu but not from the command", which is a bad hour for whoever hits
 * it. `null` when no workspace resolves — the caller says what to do about that, because the answer differs
 * (the menu offers setup; the verb prints and exits).
 */
/**
 * Everything a work flow needs EXCEPT how to ask.
 *
 * `ask` is deliberately not here: it belongs to whoever owns the terminal, and each of the
 * three callers owns a different one. Omitting it makes that obligation a compile error
 * rather than a runtime shrug — which is how the review offer (#203) came to build a flow
 * with no asker and silently skip a key prompt.
 */
function buildWorkDeps(me: string | null): Omit<Parameters<typeof runWorkFlow>[0], "ask"> | null {
  const fs = createNodeFs();
  const env = createNodeEnv();
  const runGh: RunGh = retryTransient((args) => runProcess("gh", args, { pgm: "gov-work:cli:main", fn: "gh" }));
  const resolved = prjResolveGov(env);
  if (!resolved.ok) return null;
  const cfgPath = path.join(resolved.home, "org-config.yaml");
  const cfgText = fs.readFile(cfgPath);
  if (!cfgText) return null;
  const config = loadOrgConfigText(cfgText);
  // The fork question's two halves: what seed proposed, and how to record it. The
  // ASKING belongs to runWorkFlow, which owns the terminal (#194).
  const pendingRepoOverridesFn = (): readonly { readonly from: string; readonly to: string }[] => pendingRepoOverrides;
  const applyRepoOverrides = (o: readonly { readonly from: string; readonly to: string }[]): boolean => {
    const before = fs.readFile(cfgPath);
    if (before === null) return false;
    const after = withRepoOverrides(before, o);
    if (after === null) return false;
    fs.writeFile(cfgPath, after);
    pendingRepoOverrides = [];
    return true;
  };
  setEvidenceFor(resolved.home, config.githubOrg);
  // The quiet evidence notice under the session manifest (spec 02 A19): the subscription decides (D6) — whenever the
  // paid module is not installed here. File look-ups only.
  const evidenceNotice = (): string | null =>
    !discoverModule({ env: process.env }) ? noticeOnce("manifest", process.env) : null;
  return {
    evidenceNotice,
    projects: createGhProjects(runGh),
    anchor: createGhAnchor(runGh),
    fs,
    pendingRepoOverrides: pendingRepoOverridesFn,
    // The three facts the agent menu needs (#195): what is on PATH, what keys are
    // set (presence only — never the value), and what this org has approved.
    hasTool: (cmd: string) => tryRun(cmd, ["--version"]) !== undefined,
    // VS Code, for the agents' "in VS Code" way (F232) — found inside the app when `code` is not on PATH.
    vscodeCli: () => vscodeCli((c) => tryRun(c, ["--version"]) !== undefined, (p) => fsSync.existsSync(p), process.platform, process.env.HOME),
    vscodeHasExtension: (id: string) => {
      const cli = vscodeCli((c) => tryRun(c, ["--version"]) !== undefined, (p) => fsSync.existsSync(p), process.platform, process.env.HOME);
      return Boolean(cli && vscodeHasExt(cli, id));
    },
    // F237: a vendor's download page, only after the person's yes. The platform's own opener; the caller prints the
    // address either way.
    openPage: (url: string) => {
      const [cmd, args] = process.platform === "darwin" ? ["open", [url]] as const
        : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] as const
          : ["xdg-open", [url]] as const;
      return okProcess(cmd, args, { pgm: "gov-work:cli:main", fn: "openPage" });
    },
    machine: machineLabel(process.platform, process.arch),
    // Only ever called after the person's yes (work-flow.ts `ready`).
    addVscodeExtension: (id: string) => {
      const cli = vscodeCli((c) => tryRun(c, ["--version"]) !== undefined, (p) => fsSync.existsSync(p), process.platform, process.env.HOME);
      return Boolean(cli && okProcess(cli, ["--install-extension", id], { pgm: "gov-work:cli:main", fn: "vscode-extension" }) && vscodeHasExt(cli, id));
    },
    env: process.env,
    approvedAgents: () => parseAuthorizedAgents(fs.readFile(path.join(resolved.home, GOVERNANCE_PATH))),
    // The joiner's ordinary case: nothing installed, and the org already chose what
    // should be. Same plan and same performer as `gov agent install` — one path.
    installAgent: async (id: string, ask: AskFns) => {
      const policy = fs.readFile(path.join(resolved.home, GOVERNANCE_PATH));
      const plan = planAgentInstall(id, parseAuthorizedAgents(policy), (cmd: string) => tryRun(cmd, ["--version"]) !== undefined);
      if (!plan.ok) { process.stdout.write(`  ${plan.message}\n`); return false; }
      return await performAgentInstallReal(plan, ask);
    },
    // THE GOVERNING FILES, COPIED FROM THE DEFAULT BRANCH INTO THE PROJECT (PRJ-121, 2026-09-22) — so an agent that
    // sandboxes its reads to the project folder can read them. See lifecycle/governance-snapshot.ts.
    snapshotGovernance: (projectDir: string) => snapshotGovernance({
      git: (args) => tryRunProcess("git", [...args], { pgm: "gov-work:cli:main", fn: "snapshot-git" }) ?? null,
      write: (file, content, mode) => {
        fsSync.mkdirSync(path.dirname(file), { recursive: true });
        // Last launch's copy is read-only (0444): make it writable, replace it, then set the mode again.
        try { fsSync.chmodSync(file, 0o644); } catch { /* not there yet */ }
        fsSync.writeFileSync(file, content, "utf8");
        fsSync.chmodSync(file, mode);
      },
      now: () => new Date(),
    }, projectDir, config.workspaceRepo, config.defaultBranch || "main"),
    applyRepoOverrides,
    // F16: a governance repository on an older framework layout cannot seed a project — checked before one is offered.
    seedBlocked: () => {
      const home = resolved.home;
      const c = assessFrameworkCurrency((rel) => fsSync.existsSync(path.join(home, rel)), null, readCliVersion());
      if (c.canStartWork) return null;
      const owner = policyOwnerFacts(fs.readFile(path.join(home, GOVERNANCE_PATH)), cfgText, me);
      return cannotStartWorkLines(c.gaps, owner);
    },
    // govHome is the default-branch clone — GOV-FRM-456 requires governance be read from there,
    // never from the project-branch worktree. See sessionStartPrompt.
    config: { orgName: config.orgName || undefined, githubOrg: config.githubOrg, workspaceRepo: config.workspaceRepo, agentWorkRoot: config.agentWorkRoot, govHome: resolved.home, defaultBranch: config.defaultBranch || "main" },
    // The harness mirror reads the default branch through this (GOV-FRM-456).
    git: (repo: string, args: readonly string[]) => tryRun("git", ["-C", repo, ...args]) ?? null,
    me,
    canWriteBoard: (n) =>
      tryRun("gh", ["api", "graphql", "-f", "query=query($o:String!,$n:Int!){organization(login:$o){projectV2(number:$n){viewerCanUpdate}}}", "-F", `o=${config.githubOrg}`, "-F", `n=${n}`, "--jq", ".data.organization.projectV2.viewerCanUpdate"]) !== "false",
    // F135: seeded = the project branch is on the governance remote. One ls-remote, for the picked project only;
    // a failed call is null ("could not ask"), never false — false would send a seeded project to `seed`.
    projectBranchOnRemote: (branch: string) => {
      const out = tryRun("git", ["-C", resolved.home, "ls-remote", "--heads", "origin", branch]);
      if (out === undefined) return null;
      return out.split("\n").some((l) => l.trim().endsWith(`refs/heads/${branch}`));
    },
    run: runAny,
    prompt: async () => "",
    print: () => {},
    // stdout carries the prompt and NOTHING else, so `--print-prompt` can be captured or piped; every other
    // line the flow writes goes to stderr through `print`.
    printPrompt: (prompt) => process.stdout.write(`${prompt}\n`),
    // Launch with cwd = the project dir via the tested spec: detached (GUI editor) opens and returns;
    // a terminal agent or shell inherits stdio and blocks until it exits.
    launch: async (agent, cwd, inject) => {
      // VERIFY BEFORE LAUNCHING, AND REFUSE (Policy Owner, 2026-09-11).
      //
      // The guarantee gov makes is that the governance requirements are in the agent's context
      // at launch and on every turn, "from a file gov placed and VERIFIED at the start of the
      // session". Placing happens in `ensureRootProtocol`, upstream of here. This is where the
      // verification has teeth — because a guarantee that degrades to a warning when it fails is
      // the same fallback-indistinguishable-from-success this project keeps removing.
      //
      // Only agents gov claims to govern are gated: `harnessFileFor` returning null means gov
      // never promised anything for that target (`--agent shell`, chatgpt-web), and the loud
      // "nothing governs its session yet" further down is the honest answer there.
      // THE SESSION IS AN AGENT'S (plan 03 L07, Q6): everything it starts inherits the marker, so `gov signal` run
      // from inside the agent refuses to send and points at a draft instead. Set on gov's own environment because the
      // agent's spawn inherits it, and gov exits when the agent does.
      process.env[AGENT_SESSION_ENV] = agent;
      const gate = harnessFileFor(agent);
      if (gate) {
        const v = verifyAgentContext(fs, cwd, gate);
        const rv = reporter(stdoutColor());
        if (!v.ok) {
          // NOTHING IS IN CONTEXT. The only two ways to reach here are an absent file and an
          // empty one, so there is no "maybe it is yours" to hedge about.
          process.stderr.write(`\n${rv.fail(`gov will not start ${agent} — nothing would govern the session.`)}\n`);
          process.stderr.write(`  Expected the session-start protocol at ${v.at}, but ${v.why}.\n`);
          process.stderr.write("  gov mirrors that file from your governance repo on every launch, so this\n");
          process.stderr.write(`  usually means ${gate} is missing from the repo itself.\n`);
          process.stderr.write("  Pull the framework's protocol into your organization:  gov upgrade\n");
          return 1;
        }
        if (!v.current) {
          process.stderr.write(`\n${rv.warn(`${agent}'s instructions are not the protocol this gov renders.`)}\n`);
          process.stderr.write(`  ${v.at}\n`);
          process.stderr.write(`  ${v.why}.\n`);
          process.stderr.write("  The session is going ahead — that file is your organization's, mirrored\n");
          process.stderr.write("  from your governance repo. To take the current protocol:  gov upgrade\n");
        }
      }

      // ── A GOV-LAUNCHED SESSION CLEARS `rules-pending` (design §8) ────────────────────────────────────────
      //
      // THE ONE CLEARING AN AGENT CANNOT PERFORM. `ensureRootProtocol` has just re-placed every harness file
      // from the governance repo, and `verifyAgentContext` above refused to hand over a session that is not
      // governed — so at this line gov KNOWS the session about to start will read the current rules. Clearing
      // is not a claim anybody makes here; it is a consequence of a launch the agent does not control, which is
      // exactly what §8 asks for: "either a launch it does not control, or an attribution to a person".
      //
      // `gov rules reload` is the attribution half, and it lives in `dispatch.ts`. An agent typing THAT is
      // recorded by name in the run log; an agent cannot reach THIS one at all, because reaching it means
      // having been started by it.
      //
      // Cleared BEFORE the launch, not after: `spawnSync` blocks until a terminal agent exits, so clearing
      // afterwards would leave every mutating verb refusing for the whole session — the one the clearing exists
      // to unblock.
      if (me && config.agentWorkRoot) {
        const pending = readPending(fs, config.agentWorkRoot, me);
        if (pending) {
          clearPending(fs, config.agentWorkRoot, me);
          log("info", "a gov-launched session cleared the pending rules marker", "gov-work:cli:main", "launch",
            { agent, login: me, hash: pending.hash, clauses: pending.clauses.length, recordedBy: pending.by });
          const rp = reporter(stdoutColor());
          process.stderr.write(`\n${rp.step(`${pending.clauses.length} rule(s) changed since your last session — this one starts with the new ones.`)}\n`);
          for (const cl of pending.clauses.slice(0, 6)) process.stderr.write(`    ${cl}\n`);
          if (pending.clauses.length > 6) process.stderr.write(`    … and ${pending.clauses.length - 6} more\n`);
        }
      }

      // THE STORED KEY IS LOADED BEFORE THE LAUNCH IS CHOSEN (F196): whether IBM Bob runs `-p` or interactive depends
      // on whether its key is present, so loading it afterwards would pick the wrong route for a key gov stored.
      const credEnv = AGENT_CATALOG.find((a) => a.id === agent)?.credentialEnv;
      // A LATER SESSION GETS THE KEY TOO. It used to start without it whenever the person had not exported it
      // themselves — so a key pasted once was gone the moment gov exited (walk, 2026-09-21).
      if (credEnv) loadStoredKey(agent, AGENT_CATALOG.find((a) => a.id === agent)?.tool ?? agent, credEnv, config.agentWorkRoot, me ?? "", process.stderr);
      const s = agentLaunchSpec(agent, cwd, inject, process.env, AGENT_CATALOG, fsSync.existsSync, process.platform, helpTextOf);
      // NO SILENT SHELL (#199). An agent gov cannot start is said out loud, with the directory, so
      // the person can start it themselves. Substituting a shell here is what let five approved
      // agents report a successful start and open a bare prompt instead.
      if (!s) {
        process.stderr.write(`  gov cannot start '${agent}' — it has no command gov knows how to run.\n`);
        process.stderr.write(`  The project is ready at ${cwd}. Start it there yourself, or: gov work --agent shell\n`);
        return 1;
      }
      // SAYING IT FIRST IS NOT ENOUGH (#218).
      //
      // #207 printed the prompt before launching, reasoning that anything written afterwards
      // competes with a full-screen UI. That is true and insufficient: an agent whose UI takes
      // the ALTERNATE SCREEN does not compete with what came before, it ERASES it. A walk-through
      // ended with the agent idle at its own prompt, the instruction gone, and the session-start
      // protocol never run — the exact outcome the printing existed to prevent.
      //
      // No repository instructions file fixes this either. AGENTS.md and CLAUDE.md tell an agent
      // how to behave once it is answering; they cannot make one SPEAK FIRST. Nothing gov ships
      // can — the Claude-only hook that could was removed for consistency (2026-09-11) — so
      // every agent acts only on a first message, and the first message has to survive to be
      // sent. For the eight with a wired `promptArgv` it is handed over as argv and survives by
      // construction; this branch is the remainder.
      //
      // So write it to a file the agent can be pointed at afterwards, and WAIT before launching.
      // The pause is the part that matters: it puts the text on a screen nobody is about to
      // clear, for as long as the person needs to copy it.
      if (s.promptToPaste) {
        const r1 = reporter(stdoutColor());
        // A read-only project is not a reason to refuse to launch — the prompt is still
        // printed below, and the file is a convenience for recovering it afterwards.
        const saved = ((): string | null => {
          try {
            const dir = path.join(cwd, ".gov");
            fsSync.mkdirSync(dir, { recursive: true });
            const at = path.join(dir, "session-prompt.md");
            fsSync.writeFileSync(at, `${s.promptToPaste}\n`, "utf8");
            return at;
          } catch { return null; }
        })();
        // WHAT ACTUALLY GOVERNS THE SESSION (walk of 2026-09-10, items 2 and 6).
        //
        // This used to open with "gov does not know how <agent> takes a first message, so it is
        // starting bare" and then five lines to paste. Both halves misled. gov cannot make ANY
        // agent speak first, so "does not know" reads as a gap in gov where the truth is a
        // property of every CLI agent there is.
        //
        // And "starting bare" was wrong wherever a harness file exists. `ensureRootProtocol`
        // mirrors that file into the project on every launch, and the agent reads it on every
        // turn — which governs the whole session, not merely its opening. So the honest
        // instruction is "say anything", and the five-line paste is the fallback for an agent
        // that has no such file, not the primary route.
        const harness = harnessFileFor(agent);
        process.stderr.write("\n");
        if (s.clipboardPrompt) {
          // F236 (ruled 2026-12-10): this release cannot take the first message, so it opens with nothing to send.
          const cp = s.clipboardPrompt;
          process.stderr.write(`${r1.step(`This version of ${cp.tool} cannot take gov's first message, so it opens empty.`)}\n`);
          if (copyToClipboard(s.promptToPaste)) {
            process.stderr.write(`${r1.act(`The session-start protocol is on your clipboard. Paste it into ${cp.tool} and press Enter.`)}\n`);
          } else {
            process.stderr.write(`${r1.act(`Paste this into ${cp.tool} as your first message and press Enter:`)}\n\n${s.promptToPaste}\n\n`);
          }
          if (cp.updateHint) process.stderr.write(`${r1.step(`Updating ${cp.tool} removes this step: ${cp.updateHint}`)}\n`);
        } else if (harness) {
          process.stderr.write(`${r1.step(`${agent} reads ${harness} in this project, and it carries the session-start protocol.`)}\n`);
          process.stderr.write(`${r1.act("Say anything to begin — the protocol runs before it answers you.")}\n`);
          if (saved) process.stderr.write(`${r1.act(`If it does not, paste ${saved} as your first message.`)}\n`);
        } else {
          process.stderr.write(`${r1.step(`gov has no instructions file for ${agent}, so nothing governs its session yet.`)}\n`);
          process.stderr.write(`${r1.act("Paste this as your first message — it runs the session-start protocol:")}\n\n`);
          process.stderr.write(`${s.promptToPaste}\n\n`);
          if (saved) process.stderr.write(`${r1.step(`Saved to ${saved} — ${agent} may be able to read it directly.`)}\n`);
        }
        await pauseBeforeLaunch(agent);
      }

      // WHAT THE FIRST-RUN NOTE AND THE PROTOCOL CONFIRMATION HAVE IN COMMON: neither depends on
      // HOW the prompt is delivered. Both used to live inside the paste branch, so wiring
      // `promptArgv` for an agent silently removed its licence warning — a fix taking away an
      // unrelated fix, which is the shape of regression that only a test catches.
      const r2 = reporter(stdoutColor());
      if (s.promptArgvUsed) {
        // SAY THAT GOVERNANCE HAPPENED. The protocol is being handed over as the agent's first
        // message; an adopter who cannot see that has no way to tell a governed launch from a
        // bare one, and the difference is the whole point.
        process.stderr.write(`\n${r2.step(`Handing ${agent} the session-start protocol as its first message.`)}\n`);
      }
      const note = firstRunNote(agent);
      if (note) for (const l of note) process.stderr.write(`${r2.step(l)}\n`);
      // THE LAUNCH, AND WHETHER THE KEY WENT WITH IT. #213's last wrong fix stored the key
      // correctly and then launched the agent without it — and gov's output is identical
      // either way, because storing and passing are different acts and only one of them shows.
      // The env var's PRESENCE is recorded, never its value (no secret in a log).
      // (the stored key was loaded above, before the launch was chosen)
      // `args` WENT IN UNREDACTED while every other logged invocation passed through `redactArgv`
      // (run-process.ts). For eight of ten agents `args` is the whole session-start prompt, so anything a prompt
      // carries went to the log with it — and the inconsistency was invisible, because this is the one place that
      // logs an invocation without going through `runProcess`.
      phase("agent-launch", "gov-work:cli:main", { agent });                  // the walk's step 6 ends at the manifest (#276)
      log("info", "launching the agent", "gov-work:cli:main", "launch", {
        agent, cmd: s.cmd, args: redactArgv(s.args), cwd, detached: s.detached === true,
        promptDelivery: s.promptToPaste ? "paste" : "argv",
        ...(credEnv ? { credentialEnv: credEnv, credentialPresent: Boolean(process.env[credEnv]) } : {}),
      });
      closeLog();                              // spawnSync blocks until the agent exits; flush first
      // THE AGENT'S EXTENSION IS NEVER ADDED HERE (Policy Owner, 2026-12-10: ask first). The picker asks and adds it;
      // a launch that skipped the picker (--agent=, work.agent.ask never) only SAYS it is missing.
      const extMissing = Boolean(s.ensureExtension && !vscodeHasExt(s.ensureExtension.cli, s.ensureExtension.id));
      if (extMissing) {
        process.stderr.write(`  ${s.ensureExtension!.id} is not in VS Code, so the agent will not be there. Add it from VS Code's Extensions view.\n`);
      }
      if (s.detached) {
        // A desktop agent (`code`, `cursor`) is a .cmd shim on Windows — resolved like every other spawn (#223).
        const detach = (cmd: string, args: readonly string[]): boolean => {
          let dp: SpawnPlan;
          try { dp = planSpawn(cmd, args); } catch (e) { process.stderr.write(`  ${(e as Error).message}\n`); return false; }
          spawn(dp.file, [...dp.args], { cwd, stdio: "ignore", detached: true, ...(dp.verbatim ? { windowsVerbatimArguments: true } : {}) }).unref();
          return true;
        };
        if (!detach(s.cmd, s.args)) return 1;
        // THE AGENT'S PANEL, WITH THE PROTOCOL FILLED IN (PRJ-121 F234, Policy Owner 2026-12-10). VS Code opened on its
        // own default chat and the protocol waited for a first message nobody had been told to type. The link is
        // handled by the window that has focus, so it goes once the project's window has had time to open.
        if (s.openUrl && !extMissing) {
          await new Promise((r) => setTimeout(r, 3000));
          if (detach(s.openUrl.cli, ["--open-url", s.openUrl.url])) {
            const r3 = reporter(stdoutColor());
            process.stderr.write(`\n${r3.step(`${AGENT_CATALOG.find((a) => a.id === agent.slice(0, agent.indexOf("@")))?.tool ?? agent} opens in VS Code with the session-start prompt filled in.`)}\n`);
            process.stderr.write(`${r3.act("Press Enter in its panel to send it — the protocol runs first.")}\n`);
          }
        }
        return 0;
      }

      const runIt = (args: readonly string[]): { status: number; error: boolean; ms: number } => {
        const at = Date.now();
        // THE REAL TERMINAL, NOT ITS ALIAS (PRJ-121 F231). The installer runs inside `curl … | bash`, so it can only
        // hand gov a terminal by `gov < /dev/tty`. Claude Code (a Bun program) then died at once on macOS —
        // `EINVAL: invalid argument, kqueue` — because kqueue will not watch the /dev/tty alias. The device behind
        // it (/dev/ttys003) is what a shell gives an agent, and it works; so the agent gets that.
        const tty = realTerminalFor(0);
        try {
          const rr = { status: runInteractive(s.cmd, [...args], { cwd, pgm: "gov-work:cli:main", fn: "agent-launch", meta: { agent: s.cmd, ...(tty ? { stdin: tty.path } : {}) }, ...(tty ? { spawn: { stdio: [tty.fd, "inherit", "inherit"] } } : {}) }) };
          return { status: rr.status, error: rr.status !== 0, ms: Date.now() - at };
        } finally {
          if (tty) try { fsSync.closeSync(tty.fd); } catch { /* closed with the process */ }
        }
      };

      // A ONE-SHOT FIRST MESSAGE IS READ AS IT RUNS, NOT HIDDEN (PRJ-121, 2026-09-22). An agent with `resume`
      // prints a task id we need; so its output is passed straight through to the terminal AND kept, and the id
      // is found in the copy. Capturing without passing through was rejected: a licence screen or a sign-in URL
      // in that run would be invisible, and the launch would look hung.
      const runCapture = (args: readonly string[]): Promise<{ status: number; error: boolean; ms: number; out: string }> =>
        new Promise((resolve) => {
          const at = Date.now();
          let out = "";
          let done = false;
          const finish = (v: { status: number; error: boolean; ms: number; out: string }): void => { if (!done) { done = true; resolve(v); } };
          const keep = (b: Buffer, to: NodeJS.WriteStream): void => { to.write(b); out = (out + b.toString("utf8")).slice(-65536); };
          let cp: SpawnPlan;
          try { cp = planSpawn(s.cmd, args); } catch (e) { process.stderr.write(`  ${(e as Error).message}\n`); finish({ status: 127, error: true, ms: Date.now() - at, out }); return; }
          const child = spawn(cp.file, [...cp.args], { cwd, stdio: ["inherit", "pipe", "pipe"], ...(cp.verbatim ? { windowsVerbatimArguments: true } : {}) });
          child.stdout?.on("data", (b: Buffer) => keep(b, process.stdout));
          child.stderr?.on("data", (b: Buffer) => keep(b, process.stderr));
          child.on("error", () => finish({ status: 1, error: true, ms: Date.now() - at, out }));
          child.on("close", (code) => finish({ status: code ?? 0, error: false, ms: Date.now() - at, out }));
        });
      const firstRun = async (args: readonly string[]): Promise<{ status: number; error: boolean; ms: number; out?: string }> =>
        s.resume ? await runCapture(args) : runIt(args);

      let r: { status: number; error: boolean; ms: number; out?: string } = await firstRun(s.args);
      // SAY WHICH FAILURE IT WAS (F231). Every non-zero exit used to print "is it installed and on PATH?" — so a
      // Claude Code that started and then crashed was reported as missing. 127 is gov's "not found" (run-process).
      if (r.error) {
        process.stderr.write(r.status === 127
          ? `  could not launch '${s.cmd}' — is it installed and on PATH?\n`
          : `  '${s.cmd}' started and then stopped with exit status ${r.status} — its own message above says why.\n`);
        return 1;
      }

      // AN ACCOUNT, NOT A FIRST RUN (F24, 2026-10-08). IBM Bob exited "Your Free trial has expired … Upgrade your plan
      // to continue", and the first-run text below called it "accepting a licence, or signing in" and offered to open
      // Bob again — a loop nobody on this machine can leave. A trial, a quota or a rejected key is between the person
      // and the vendor: the work flow says so and offers the other approved agents. Only output gov CAPTURED can be
      // read (an agent that owns the terminal shows its own error); a licence or sign-in still takes the path below.
      const acct = r.status !== 0 ? recogniseAccountFailure(agent, r.out ?? "") : null;
      if (acct) {
        log("warn", "the agent's account stopped it", "gov-work:cli:main", "launch", { agent, reason: acct.reason, status: r.status });
        return { blocked: "account" as const, reason: acct.reason };
      }

      // A FIRST-RUN GATE THE ADOPTER HAS JUST READ — see IMMEDIATE_EXIT_MS above for why this
      // reacts to an exit rather than to a parsed error, and why the offer is to hand over THIS
      // terminal rather than open another one.
      //
      // Only when the protocol travelled as argv: the paste path already leaves the person in
      // the agent, where any licence screen appears on its own.
      if (r.status !== 0 && r.ms < IMMEDIATE_EXIT_MS && s.promptArgvUsed) {
        const r3 = reporter(stdoutColor());
        process.stderr.write(`\n${r3.warn(`${agent} stopped straight away, before the protocol could reach it.`)}\n`);
        process.stderr.write("  Agents often need something done once by hand on a first run — accepting a\n");
        process.stderr.write("  licence, or signing in. Whatever it just asked you for, gov will not do on\n");
        process.stderr.write("  your behalf.\n\n");
        process.stderr.write(`  gov can hand this terminal to ${agent} so you can settle it now. Do that,\n`);
        process.stderr.write(`  quit ${agent}, and gov will hand it the protocol again.\n\n`);
        if (await askYes(`Open ${agent} here`)) {
          // No prompt argv: that is the whole point — the agent starts the way it starts on its
          // own, so whatever screen it was withholding is shown.
          process.stderr.write(`\n${r3.step(`${agent} has the terminal. Quit it when you are done.`)}\n\n`);
          runIt([]);
          process.stderr.write(`\n${r3.step(`Handing ${agent} the session-start protocol again.`)}\n\n`);
          r = await firstRun(s.args);
          const again = r.status !== 0 ? recogniseAccountFailure(agent, r.out ?? "") : null;
          if (again) return { blocked: "account" as const, reason: again.reason };
        }
        // STILL NO, AND SAID SO. A retry that fails silently would leave an adopter believing
        // the session is governed when nothing was ever delivered.
        if (r.status !== 0) {
          process.stderr.write(`\n${r3.fail(`${agent} still will not take the protocol as a first message.`)}\n`);
          // SAY THE CAUSE GOV ALREADY KNOWS, instead of shrugging at it.
          //
          // A walk on 2026-09-14 ended here. The handover itself worked — Bob refused, gov
          // offered the terminal, the person took it, gov retried — and then Bob said:
          //
          //     Error: Bob API key is required. Set BOB_API_KEY environment variable.
          //
          // while gov printed only "still will not take the protocol". gov holds both halves of
          // that diagnosis: the catalog names the agent's credential variable, and the
          // environment says whether it is set. Printing a shrug over the top of two facts it
          // has is the same defect as the sign-in screen disclaiming a desktop verdict it had.
          //
          // Only asserted when the variable is genuinely absent. If a key IS set and the agent
          // still refuses, the cause is something else and guessing would send someone to
          // re-paste a key that was never the problem.
          const needsKey = Boolean(credEnv) && !process.env[credEnv!];
          if (needsKey) {
            const say2 = (t: string): void => { for (const l of wrap(t)) process.stderr.write(`${l}\n`); };
            process.stderr.write("\n");
            say2(`${credEnv} is not set, and ${agent} needs it to take a first message.`);
            const hint = desktopHint();
            if (preferCli(hint)) {
              // The other route is a browser, and gov has already concluded there is not one.
              // Saying so is what turns "try again" into "try the other option".
              // Two sentences, deliberately: `browserCaveat` already ends in its own "so …"
              // clause, and joining them produced "so a browser probably cannot open — so a key
              // is the only route". Interpolated prose cannot be punctuated from the outside.
              say2(`Its only other route is a browser sign-in, and ${browserCaveat(hint)}.`);
              say2("A key is the only route that works on this machine.");
            }
            process.stderr.write("\n");
            say2(`Run gov again and choose "Paste an API key" when it asks how to sign in.`);
          }
          process.stderr.write(`\n  Or start ${agent} yourself in ${cwd} and paste this as your first message:\n\n`);
          process.stderr.write(`${s.promptText}\n\n`);
        }
      }
      // THE PROTOCOL WAS ANSWERED — NOW HAND OVER THE SESSION (PRJ-121, 2026-09-22). For an agent whose first-
      // message mode exits, stopping here left the person at a shell under a manifest ending "Awaiting: your
      // direction". Reopen that conversation instead: the protocol and its answer are in its history.
      if (s.resume && r.status === 0) {
        const r4 = reporter(stdoutColor());
        const id = s.resume.taskIdPattern.exec(r.out ?? "")?.[1];
        if (id) {
          process.stderr.write(`\n${r4.step(`${agent} has answered the protocol. Reopening that conversation so you can carry on in it.`)}\n\n`);
          r = runIt(s.resume.argv.map((a) => a.replaceAll("{taskId}", id)));
        } else {
          // No id is not a reason to leave the person at a shell, and not a licence to guess one.
          process.stderr.write(`\n${r4.warn(`${agent} answered the protocol, but gov could not find its task id.`)}\n`);
          process.stderr.write(`  Opening ${agent}'s list of tasks — the newest is the one gov just ran.\n\n`);
          r = runIt(s.resume.pickerArgv);
        }
      }
      return r.status;
    },
  };
}

/**
 * `gov work [--project=<regex>] [--agent=<kind>] [--seed] [--print-prompt]` — the one command.
 *
 * It walks the state ladder and does the missing rungs: not cloned → join; not started → seed (with
 * consent); ready → launch the agent with the session-start prompt. Both flags are optional; supply both
 * and it runs start to finish without a prompt, which is what makes it usable from a script.
 *
 * WITH NO TERMINAL, an unresolved choice FAILS NAMING THE FLAG that would have resolved it. It does not
 * guess a project or an agent: there is nobody to correct a wrong guess, and a session started on the wrong
 * project is worse than no session.
 */
/**
 * `gov agent install <id>` — lifted out of the router for the reason the router itself gives
 * for `work`: it asks questions and it spawns things, and neither belongs in a pure route.
 *
 * It also gets to OWN the terminal here. That is the whole of #213: one reader per run, and
 * everything that needs to ask borrows it. When this ran through `route` it had no reader of
 * its own and reached for the terminal directly — which was harmless standing alone and lost
 * a race the moment the same code was reached from the menu.
 */
export async function runAgentInstall(argv: readonly string[]): Promise<number> {
  const id = argv[2];
  if (!id) { process.stderr.write("usage: gov agent install <id>\n"); return 1; }
  const r = prjResolveGov(createNodeEnv());
  if (!r.ok) { process.stderr.write("  No governance workspace resolved. Run `gov setup`, then `gov org add/use`.\n"); return 1; }
  const fs = createNodeFs();
  const policy = fs.readFile(path.join(r.home, GOVERNANCE_PATH));
  const plan = planAgentInstall(id, parseAuthorizedAgents(policy), (cmd: string) => tryRun(cmd, ["--version"]) !== undefined);
  if (!plan.ok) { process.stdout.write(`  ${plan.message}\n`); return 1; }

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const prompt = (q: string): Promise<string> => new Promise((res) => rl.question(askLine(q), res));
  try {
    return await performAgentInstallReal(plan, askFns(rl, prompt)) ? 0 : 1;
  } finally { rl.close(); }
}

/**
 * `gov app setup|check` — the org's GitHub App, through which code repos' checks read the governance rules
 * (app-verb.ts). Out of the synchronous router because `setup` waits on a browser: GitHub's redirect comes back to a
 * loopback listener, which is an await.
 */
export async function runApp(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const override = flagStr(parsed.flags, "gov-home") ?? process.env.PRJ_GOV_HOME;
  const r = override ? null : prjResolveGov(createNodeEnv());
  if (r && !r.ok) { process.stderr.write(`${resolveFailureMessage(r)}\n`); return r.code; }
  const home = override ? path.resolve(expandTilde(override)) : (r as { home: string }).home;
  const fs = createNodeFs();
  const cfgText = fs.readFile(path.join(home, "org-config.yaml"));
  if (cfgText === null) { process.stderr.write(`gov app: no org-config.yaml at ${home}\n`); return 1; }
  const config = parseOrgConfig(cfgText);
  const codeRepos = appCodeRepos(fs, home, config, flagStr(parsed.flags, "project"), "gov-work:cli:app");
  const res = await appCommand(parsed.positionals, parsed.flags, {
    gh: ghRunner("gov-work:cli:app"),
    loopback: startLoopback,
    readFile: (f) => fs.readFile(f),
    writeFile: (f, t) => fs.writeFile(f, t),
    say: (l) => process.stdout.write(`${l}\n`),
    newState: () => randomBytes(16).toString("hex"),
    codeRepos,
    // The key is read once and handed to gh's stdin; it is never logged (run-process logs neither stdin nor stdout).
    readStdin: () => fsSync.readFileSync(0, "utf8"),
    removeFile: (f) => fsSync.rmSync(f),
  }, {
    home, githubOrg: config.githubOrg, orgSlugLower: config.orgSlugLower,
    workspaceRepo: config.workspaceRepo, defaultBranch: config.defaultBranch,
  }, parsed.positionals[0] === "check" ? { codeRepos: codeRepos() } : undefined);
  for (const line of res.lines) process.stdout.write(`${line}\n`);
  return res.code;
}

/**
 * The project's linked CODE repositories, which need the App's secrets: the board named by `--project`, or by the
 * governance repo's project branch. Read lazily — `gov app setup` asks only once it holds the key.
 */
function appCodeRepos(fs: ReturnType<typeof createNodeFs>, home: string, config: { githubOrg: string; workspaceRepo: string },
  project: string | undefined, pgm: string, timeoutMs?: number): () => LinkedRepos {
  return () => {
    const branch = tryRun("git", ["-C", home, "symbolic-ref", "--quiet", "--short", "HEAD"])?.trim() ?? "";
    const n = project !== undefined ? boardNumberFromProjectId(project) : boardNumberFromBranch(branch);
    if (n === null) {
      return { ok: false, reason: project !== undefined
        ? `'${project}' is not a project id`
        : `the governance repo is on ${branch || "no branch"}, not a project branch — pass --project <id> to name one` };
    }
    return checkScopeDeps(fs, config, pgm, timeoutMs).linkedRepos(n);
  };
}

/**
 * REMEMBER WHO THIS IS, for the next run's log folder (PRJ-121, 2026-09-23).
 *
 * The folder is keyed by the GitHub login, and asking `gh` costs a process — so a log must never ask. Whoever
 * has just paid for the answer writes it down, and the next run reads the file. Best effort throughout: an
 * unknown login only means the run logs to `~/.gov/logs/` instead.
 */
function rememberLogin(login: string | null | undefined): void {
  try { const slug = runContext().orgSlug; if (login && slug) cacheLogin(slug, login); } catch { /* next time */ }
}

/** The gov home and its org-config, resolved the way {@link main} resolves them — for the async verbs. */
function resolveHomeConfig(flags: Record<string, string | boolean>): { home: string; config: ReturnType<typeof parseOrgConfig> } | number {
  const override = flagStr(flags, "gov-home") ?? process.env.PRJ_GOV_HOME;
  let home: string;
  if (override) home = path.resolve(expandTilde(override));
  else {
    const resolved = prjResolveGov(createNodeEnv());
    if (!resolved.ok) { process.stderr.write(`${resolveFailureMessage(resolved)}\n`); return resolved.code; }
    home = resolved.home;
  }
  const text = createNodeFs().readFile(path.join(home, "org-config.yaml"));
  if (text === null) { process.stderr.write(`gov: no org-config.yaml at ${home}\n`); return 1; }
  return { home, config: parseOrgConfig(text) };
}

/**
 * A model key for `gov rules propose`: the environment first, then the person's credentials store (the file
 * `gov agent install <agent>` writes, loaded only when nobody else can read it). Never printed, never logged.
 */
function modelKey(envVar: string, agentId: string): string | null {
  const fromEnv = process.env[envVar]?.trim();
  if (fromEnv) return fromEnv;
  const ctx = runContext();
  if (!ctx.workRoot || !ctx.login) return null;
  const at = credentialsPathFor(expandHome(ctx.workRoot), ctx.login);
  try {
    if (!storeIsPrivate(fsSync.statSync(at).mode, process.platform)) {
      process.stderr.write(`  ! gov will not load ${at} — other users on this machine can read it (chmod 600 ${at}).\n`);
      return null;
    }
    return storedCredential(fsSync.readFileSync(at, "utf8"), envVar, agentId);
  } catch { return null; /* no store yet — the ordinary case */ }
}
const anthropicKey = (): string | null => modelKey(ANTHROPIC_KEY_ENV, "claude-code");
const geminiKey = (): string | null => modelKey(GEMINI_KEY_ENV, "gemini-code-assist");

/** `models.command`, run with the request on stdin, through the run-process chokepoint. Ten minutes at most. */
const runModelCommand = (cmd: string, args: readonly string[], input: string): string =>
  runProcess(cmd, args, { pgm: "gov-work:rules:propose:command", fn: "complete", input, timeoutMs: 600_000 });

const modelChoiceFor = (s: ModelSettings) => chooseModel(s, { anthropicKey, geminiKey, runCommand: runModelCommand });

/**
 * `gov rules propose [--all] [--pr <n>]` — ASKS at the terminal, so it is routed here and not through `route()`
 * (which neither prompts nor waits). One readline, borrowed by the interview through {@link askFns}.
 */
export async function runRulesPropose(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const prFlag = flagStr(parsed.flags, "pr");
  if (prFlag !== undefined && !/^\d+$/.test(prFlag)) { process.stderr.write(`usage: gov ${PROPOSE_USAGE}\n`); return 2; }
  const at = resolveHomeConfig(parsed.flags);
  if (typeof at === "number") return at;
  const git = (repo: string, args: readonly string[]) => tryRun("git", ["-C", repo, ...args]) ?? null;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const prompt = (q: string): Promise<string> => new Promise((res) => rl.question(askLine(q), res));
  try {
    const ask = askFns(rl, prompt);
    const r = await rulesPropose({
      git,
      head: fsTree(at.home),
      channel: terminalChannel(ask.line),
      model: (s) => lazyModel(() => modelChoiceFor(s), (d) => process.stderr.write(`  reading with ${d}\n`)),
      currentPr: () => {
        const n = tryRunProcess("gh", ["pr", "view", "--json", "number", "--jq", ".number"], { pgm: "gov-work:cli:main", fn: "propose-pr", cwd: at.home });
        return n && /^\d+$/.test(n) ? Number(n) : undefined;
      },
    }, {
      home: at.home, defaultBranch: at.config.defaultBranch, all: flagBool(parsed.flags, "all"),
      ...(prFlag !== undefined ? { pr: Number(prFlag) } : {}),
      today: new Date().toISOString().slice(0, 10),   // one clock, UTC (Q66 A): the gate reads the commit's UTC day
      author: ensureLogin(runContext()) ?? "unknown",
    });
    for (const line of r.lines) process.stdout.write(`${line}\n`);
    return r.code;
  } finally { rl.close(); }
}

/**
 * What `gov check install --all` and `gov check status` read beyond one repository: the project's linked code repos
 * from its board (through `gh`, bounded by `timeoutMs` when given — doctor must not hang offline), and the disk.
 */
function checkScopeDeps(fs: ReturnType<typeof createNodeFs>, config: { githubOrg: string; workspaceRepo: string }, pgm: string, timeoutMs?: number): ScopeDeps {
  const runGh: RunGh = (args) => runProcess("gh", args, { pgm, fn: "gh", ...(timeoutMs ? { timeoutMs } : {}) });
  return {
    linkedRepos: boardLinkedRepos(createGhBoard(timeoutMs ? runGh : retryTransient(runGh)), config.githubOrg, config.workspaceRepo),
    pathExists: (p) => fs.pathExists(p),
    listDir: (d) => fs.readdir(d),
    removeFile: (p) => fs.rm(p),
  };
}

/**
 * `gov signal …` — one project to another (plan 03 L07, spec 03 §4). Asynchronous (WorkTrackerPort) and it ASKS
 * (a person confirms each send, Q6), so it is routed from bin.ts like `check` and `work`.
 */
export async function runSignal(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const at = resolveHomeConfig(parsed.flags);
  if (typeof at === "number") return at;
  const { home, config } = at;
  const fs = createNodeFs();
  const branch = tryRun("git", ["-C", home, "rev-parse", "--abbrev-ref", "HEAD"]) ?? "";
  const projectBranch = branch.replace(/\.ISSUE-.*$/i, "");
  const r = await signalCommand(parsed.positionals, parsed.flags, {
    tracker: pickAdapter(builtInProviders, "workTracker", config.adapters.workTracker),
    govRepo: { owner: config.githubOrg, name: config.workspaceRepo },
    owner: config.githubOrg,
    login: tryRun("gh", ["api", "user", "--jq", ".login"]) ?? cachedLogin(config.orgSlugLower) ?? "",
    project: /^brnch-\d+-/i.test(projectBranch) ? projectBranch.replace(/^brnch-/i, "PRJ-") : null,
    env: process.env,
    interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    confirm: (q) => askYes(q),
    readFile: (f) => fs.readFile(path.isAbsolute(f) ? f : path.join(process.cwd(), f)),
    merge: {
      // gov's owner test, as `gov task` and `gov merge` use it (C01): write access to the project board.
      isOwner: async (p) => tryRun("gh", ["api", "graphql", "-f", "query=query($o:String!,$n:Int!){organization(login:$o){projectV2(number:$n){viewerCanUpdate}}}", "-F", `o=${p.owner}`, "-F", `n=${p.number}`, "--jq", ".data.organization.projectV2.viewerCanUpdate"]) === "true",
      repos: async (p) => {
        try {
          const b = createGhBoard(retryTransient((args) => runProcess("gh", args, { pgm: "gov-work:cli:signal", fn: "gh" }))).fetchProject({ owner: p.owner, ownerField: "organization", number: p.number });
          return { ok: true, value: b.repoUrls.filter((u) => repoNameFromUrl(u) !== config.workspaceRepo) };
        } catch (e) {
          // Reported, not thrown: merge says the repositories must be checked by hand.
          return { ok: false, reason: (e as Error).message, retryable: true };
        }
      },
    },
  });
  for (const line of r.lines) process.stdout.write(`${line}\n`);
  return r.code;
}

/**
 * `gov check run|install` with the proposer wired in: a rule binding `gov-builtin/rules-propose` runs it first
 * (asynchronously — a model, the pull request's comments, a push). Called from bin.ts; `main()` keeps the
 * synchronous path for everything else.
 */
/**
 * WHERE THIS PROCESS'S EVIDENCE RECORDS BELONG (spec 02 §5): the governance repo, the surface, and how to learn the
 * org's numeric id — asked only if the paid module runs (CI has it in the environment; locally `gh` is asked).
 */
function setEvidenceFor(home: string, githubOrg: string): void {
  setEvidenceContext({
    keychain: createKeychain(),
    surface: process.env.GITHUB_ACTIONS === "true" ? "ci" : "local",
    govHome: home,
    env: process.env,
    govVersion: readCliVersion(),
    orgId: githubOrgIdProvider(githubOrg),
  });
}

/**
 * `gov pack list | add <id>` (spec 02 §3.5) — asynchronous (it starts the paid module), so routed here like `check`.
 * `add` proposes the pack in a policy pull request from a temporary worktree; it never writes the default branch.
 */
export async function runPack(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const at = resolveHomeConfig(parsed.flags);
  if (typeof at === "number") return at;
  const { home, config } = at;
  const r = await packCommand(parsed.positionals, {
    home,
    defaultBranch: config.defaultBranch,
    today: new Date().toISOString().slice(0, 10),
    tmpDir: () => path.join(fsSync.mkdtempSync(path.join(os.tmpdir(), "gov-pack-")), "wt"),
    git: (cwd, args) => tryRun("git", ["-C", cwd, ...args]) ?? null,
    gh: (cwd, args) => tryRunProcess("gh", args, { pgm: "gov-work:cli:pack", fn: "gh", cwd }) ?? null,
    writeFile: (abs, text) => createNodeFs().writeFile(abs, text),
    removeDir: (abs) => fsSync.rmSync(path.dirname(abs), { recursive: true, force: true }),
    packs: async () => {
      const m = await ensureCheckModule({ surface: "local", govHome: home, env: process.env, govVersion: readCliVersion() }, { keychain: createKeychain() });
      return m.state === "active" ? m.module.packs : null;
    },
  });
  for (const line of r.lines) process.stdout.write(`${line}\n`);
  return r.code;
}

/**
 * `gov project <name> [--repo r] [--seed]` — the board and its anchor issue together (plan 03 L06, gadf#182).
 * Asynchronous (the ports), so it is routed from bin.ts like `check`; `--seed` hands to the synchronous `gov seed`.
 */
export async function runProject(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const at = resolveHomeConfig(parsed.flags);
  if (typeof at === "number") return at;
  const { config } = at;
  return projectCommand(parsed.positionals, parsed.flags, {
    tracker: pickAdapter(builtInProviders, "workTracker", config.adapters.workTracker),
    vcs: pickAdapter(builtInProviders, "vcs", config.adapters.vcs),
    owner: config.githubOrg,
    govRepo: { owner: config.githubOrg, name: config.workspaceRepo },
    defaultCodeBranch: config.defaultCodeBranch,
    print: (line) => process.stdout.write(`${line}\n`),
    seed: (boardUrl) => main(["seed", boardUrl]),
  });
}

export async function runCheck(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const at = resolveHomeConfig(parsed.flags);
  if (typeof at === "number") return at;
  const { home, config } = at;
  const fs = createNodeFs();
  const git = (repo: string, args: readonly string[]) => tryRun("git", ["-C", repo, ...args]) ?? null;
  const gh: Gh = (args, input) => tryRunProcess("gh", args, { pgm: "gov-work:cli:check", fn: "gh", ...(input === undefined ? {} : { input }) }) ?? null;
  setEvidenceFor(home, config.githubOrg);
  const r = await checkCommandAsync(parsed.positionals, parsed.flags, {
    git, gh, env: process.env, toolOnPath,
    paidModule: () => ensureCheckModule({ surface: process.env.GITHUB_ACTIONS === "true" ? "ci" : "local", govHome: home, env: process.env, govVersion: readCliVersion() }, { keychain: createKeychain() }),
    readFile: (f) => fs.readFile(f),
    writeFile: (f, t) => fs.writeFile(f, t),
    scope: checkScopeDeps(fs, config, "gov-work:cli:check"),
    executor: createNodeActionExecutor(),
    // A check and nothing more (F154 A): no model, no commit — it names what the author runs.
    proposeOnPr: (tag, eventName, event, repoDir) => proposeOnPullRequest(tag, eventName, event, { git, repoDir }),
  }, {
    home, defaultBranch: config.defaultBranch, defaultCodeBranch: config.defaultCodeBranch, agentWorkRoot: config.agentWorkRoot,
    githubOrg: config.githubOrg, workspaceRepo: config.workspaceRepo, posture: readPosture(createNodeFs().readFile(path.join(home, GOVERNANCE_PATH))).posture,
    runner: readGovernance(home).ci, govVersion: readCliVersion(),
  });
  for (const line of r.lines) process.stdout.write(`${line}\n`);
  return r.code;
}

/**
 * THE MACHINE FACTS `gov doctor` CHECKS — git, gh, the GitHub sign-in and its scopes, git's identity, the resolved
 * workspace and gov's own version. One function, read by `gov doctor` and by `gov ide status` (PRJ-121 F197,
 * 2026-12-02: "reuse gov doctor's checks, do not re-implement them"), so an IDE and a terminal cannot disagree
 * about whether this machine is ready.
 */
function probeMachine(env: ReturnType<typeof createNodeEnv>, fs: ReturnType<typeof createNodeFs>) {
  const resolve = prjResolveGov(env);
  let cliVersion = "unknown";
  try {
    const pkg = fs.readFile(fileURLToPath(new URL("../../../package.json", import.meta.url)));
    if (pkg) cliVersion = (JSON.parse(pkg) as { version?: string }).version ?? "unknown";
  } catch {
    /* leave "unknown" */
  }
  const gitPresent = tryRun("git", ["--version"]) !== undefined;
  // NOT GUARDED BY `gitPresent`, which is captured before the run and stays false
  // on a machine where `--fix` installs git a moment later. That stale capture
  // disabled this probe for the rest of the command, so the identity step could
  // succeed and the checklist would still report it undone — the third time in
  // this issue that a value was read before the step that changes it.
  // `git config --get` simply fails when git is absent, which is the same answer.
  const gitCfg = (k: string): string | null => {
    const v = tryRun("git", ["config", "--global", "--get", k]);
    return v && v.trim() ? v.trim() : null;
  };
  const gitIdentity = gitPresent ? { name: gitCfg("user.name"), email: gitCfg("user.email") } : undefined;
  const ghPresent = tryRun("gh", ["--version"]) !== undefined;
  // Installed and signed-in are different facts; only the second predicts whether
  // the next GitHub call works (#186).
  // CAN GOV ACT ON GITHUB — `gh api user`, not `gh auth status` (adoption walk #2): the latter fails when ANY
  // stored account is stale, while the active token works. The scopes come from the same endpoint's headers.
  const ghStatus = ghPresent ? ((): string | null => {
    try { return runProcess("gh", [...GH_SCOPES_ARGS], { pgm: "gov-work:cli:main" }); }
    catch { return null; }
  })() : null;
  const ghAuthed = ghPresent && okProcess("gh", [...GH_SIGNED_IN_ARGS], { pgm: "gov-work:cli:main" });
  const ghScopes = ghAuthed && ghStatus ? parseGrantedScopes(ghStatus) : null;
  return { resolve, cliVersion, gitPresent, gitCfg, gitIdentity, ghPresent, ghAuthed, ghScopes };
}

/** The distribution id from /etc/os-release, lowercased, or null — Fedora and Rocky both use `dnf` but need different plans. */
function readOsId(): string | null {
  try {
    const m = /^ID=("?)([^"\n]+)\1/m.exec(fsSync.readFileSync("/etc/os-release", "utf8"));
    return m?.[2]?.toLowerCase() ?? null;
  } catch { return null; }
}

/**
 * `gov ide …` — the JSON contract IDE plugins speak (PRJ-121 F197; approved by the Policy Owner, 2026-12-02).
 * The calls themselves are ide-verb.ts; this is only their wiring to the real machine.
 *
 * STDOUT IS THE CONTRACT, SO NOTHING ELSE MAY REACH IT. `open` runs `gov seed` / `gov join` in-process, and those
 * print to stdout as they always have. Rather than teach every verb a quiet mode, stdout is pointed at stderr for
 * the whole call and the one JSON line is written through the real stdout at the end — so a progress line added
 * to any verb, years from now, cannot break every IDE at once.
 */
export async function runIde(argv: readonly string[]): Promise<number> {
  const stdout = process.stdout.write.bind(process.stdout);
  const real = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) =>
    (process.stderr.write as (c: string | Uint8Array, ...r: unknown[]) => boolean)(chunk, ...rest)) as typeof process.stdout.write;
  let r: IdeResult;
  try {
    r = await ideCall(argv.slice(1));
  } catch (e) {
    log("error", "gov ide failed", "gov-work:cli:main", "runIde", { message: (e as Error)?.message ?? String(e) });
    r = ideFail(1, { code: "internal", message: `gov ide: ${(e as Error)?.message ?? String(e)}` });
  } finally {
    process.stdout.write = real;
  }
  stdout(`${ideJson(r)}\n`);
  return r.exit;
}

async function ideCall(args: readonly string[]): Promise<IdeResult> {
  const call = parseIdeArgs(args);
  if ("exit" in call) return call;
  const fs = createNodeFs();
  const env = createNodeEnv();
  const hasTool = (cmd: string): boolean => tryRun(cmd, ["--version"]) !== undefined;
  const noOrg = (): IdeResult => ideFail(1, {
    code: "no-org",
    message: "No organization is set up on this machine yet. Adopting or joining one happens in a terminal.",
    fix: "gov",
  });

  if (call.call === "status") {
    const m = probeMachine(env, fs);
    const login = m.ghAuthed ? (tryRun("gh", [...GH_SIGNED_IN_ARGS])?.trim() || null) : null;
    const cfgText = m.resolve.ok ? fs.readFile(path.join(m.resolve.home, "org-config.yaml")) : null;
    const cfg = cfgText ? loadOrgConfigText(cfgText) : null;
    const home = m.resolve.ok ? m.resolve.home : null;
    // The workspace rows are doctor's own; the network rows (branch protection, the GitHub App, the check
    // workflows) are left to `gov doctor`, because a sidebar asks this every time it opens and must answer fast.
    const report = doctor({
      gitPresent: m.gitPresent, ghPresent: m.ghPresent, ghAuthenticated: m.ghAuthed, ghScopes: m.ghScopes,
      gitIdentity: m.gitIdentity, resolve: m.resolve, activeOrg: env.readActiveOrg(),
      registeredOrgs: (() => { try { return createNodeRegistryStore().readHomes().map((h) => h.org); } catch { return []; } })(),
      cliVersion: m.cliVersion, workspaceChecked: m.resolve.ok,
      contentVersion: home ? (fs.readFile(path.join(home, "VERSION"))?.trim() ?? null) : undefined,
      orgConfigText: cfgText,
      ...(home && cfgText !== null ? {
        governanceText: fs.readFile(path.join(home, GOVERNANCE_PATH)),
        orgConfigSchemaText: fs.readFile(path.join(home, ORG_CONFIG_SCHEMA_PATH)),
      } : {}),
    });
    const plan = planFixes(
      { gitPresent: m.gitPresent, ghPresent: m.ghPresent, ghAuthenticated: m.ghAuthed, platform: process.platform, osId: readOsId(), ghScopes: m.ghScopes, gitIdentity: m.gitIdentity },
      detectPackageManager((n) => tryRun(n, ["--version"]) !== undefined),
    );
    return ideStatus({
      govVersion: readCliVersion(), login,
      org: home && cfg ? { name: cfg.orgName || null, githubOrg: cfg.githubOrg, workspace: home } : null,
      report, plan,
    });
  }

  if (call.call === "agents") {
    const r = prjResolveGov(env);
    if (!r.ok) return noOrg();
    return ideAgents({ approved: parseAuthorizedAgents(fs.readFile(path.join(r.home, GOVERNANCE_PATH))), hasTool, env: process.env });
  }

  // projects / open: the `gov work` deps, with every way of asking or launching closed off — the contract never
  // prompts, and `open` stops at "ready" (it is `gov work --no-launch`); the IDE opens the agent itself.
  const me = tryRun("gh", [...GH_SIGNED_IN_ARGS])?.trim() || null;
  rememberLogin(me);
  const base = buildWorkDeps(me);
  if (!base) return noOrg();
  const deps: Parameters<typeof runWorkFlow>[0] = {
    ...base,
    ask: neverAsks,
    // A question would hang the IDE. The one the flow can still reach (recording a fork mapping after a failed
    // seed) is answered "no", which leaves org-config.yaml alone — the same as a person declining.
    prompt: async (q) => { process.stderr.write(`${q}(no terminal: answered no)\n`); return ""; },
    print: (l) => process.stderr.write(`${l}\n`),
    launch: async () => { throw new Error("gov ide never launches an agent — the IDE opens it"); },
    installAgent: () => false,
  };
  if (call.call === "projects") return ideProjects(deps, { checkAccess: call.checkAccess });
  return ideOpen(deps, call, {
    verifyHarness: (dir, rel) => {
      const v = verifyAgentContext(fs, dir, rel);
      return v.ok ? { ok: true, at: v.at } : { ok: false, at: v.at, why: v.why };
    },
  });
}

export async function runWork(argv: readonly string[]): Promise<number> {
  const flagOf = (name: string): string | undefined => {
    const eq = argv.find((a) => a.startsWith(`--${name}=`));
    if (eq) return eq.slice(name.length + 3);
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[i + 1] : undefined;
  };
  const me = tryRun("gh", ["api", "user", "--jq", ".login"]) ?? tryRun("git", ["config", "user.email"]) ?? null;
  const deps = buildWorkDeps(me);
  // REMEMBER WHO THIS IS, for the next run's log path (PRJ-121, 2026-09-23). The log folder is keyed by the
  // GitHub login, and asking `gh` costs a process — so whoever has just paid for the answer writes it down.
  rememberLogin(me);
  if (!deps) {
    // Reachable only when the first run was skipped or declined (see runFirstRunIfNeeded), or when the
    // registry resolves but org-config.yaml does not.
    process.stderr.write("no organization is registered on this machine yet — run `gov` in a terminal to set one up.\n");
    return 1;
  }
  // A positional project id still works (`gov work PRJ-43-…`), because it did before and breaking it would
  // buy nothing; `--project` is the pattern form. The value of a flag that takes one is never the positional
  // (`--issues 'label:bug'` once read its query as a project pattern).
  const positional = workPositional(argv.slice(1));
  const pattern = flagOf("project") ?? positional;
  const agent = flagOf("agent");
  const current = projectFromPath(deps.config.agentWorkRoot, process.cwd(), path.sep);
  const interactive = process.stdin.isTTY === true;
  // Prompts and progress go to STDERR; stdout is reserved for `--print-prompt`'s single line.
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const prompt = (q: string): Promise<string> => new Promise((res) => rl.question(askLine(q), res));
  const flowDeps = { ...deps, prompt, print: (l: string) => process.stderr.write(`${l}\n`), color: stderrColor(), ask: askFns(rl, prompt) };

  // `gov work <issue-ref>[,…]` — start from issues (gadf#479). Told from a project id by the work tracker itself
  // (`parseItemRef`), so a tracker other than GitHub brings its own reference forms.
  // `--issues '<query>'`, `--parent <ref>` and `--pick` name the issues another way (slice 3).
  const query = flagOf("issues"), parent = flagOf("parent"), pick = argv.includes("--pick");
  const byFlag = query !== undefined || parent !== undefined || pick || argv.includes("--issues") || argv.includes("--parent");
  const home = resolveHomeConfig({});
  if (typeof home !== "number" && !flagOf("project") && (byFlag || positional)) {
    const tracker = pickAdapter(builtInProviders, "workTracker", home.config.adapters.workTracker);
    const refs = !byFlag && positional && tracker.parseItemRef && looksLikeIssueRefs(positional, tracker.parseItemRef.bind(tracker), home.config.githubOrg) ? positional : undefined;
    if (byFlag || refs !== undefined) {
      // A flag given with no value (`--issues` at the end) is passed on as empty, so the executor names what is missing.
      const naming = { ...(refs !== undefined ? { refs } : {}), ...(byFlag && positional ? { refs: positional } : {}),
        ...(argv.includes("--issues") || query !== undefined ? { query: query ?? "" } : {}),
        ...(argv.includes("--parent") || parent !== undefined ? { parent: parent ?? "" } : {}), ...(pick ? { pick } : {}) };
      try { return await runStartFromIssues(tracker, home.config, flowDeps, naming, argv, flagOf, agent, interactive); }
      finally { rl.close(); }
    }
  }

  try {
    return await runWorkFlow(
      flowDeps,
    {
      ...(pattern ? { projectPattern: pattern } : {}),
      ...(agent ? { agent: agent as AgentKind } : {}),
      // Standing in a project → continue it, unless a project was named (a walk, 2026-09-22).
      ...(!pattern && current ? { currentProject: current } : {}),
      // ALL FOUR picker settings, not just the page size. Three of them (`localFirst`, `localOrder`,
      // `searchThreshold`) landed with defaults that were correct and a reader that never looked at the person's
      // file — a preference gov defines, documents and then ignores is worse than one it does not offer.
      ...pickerSettingsFromPreferences(loadPreferences().prefs),
      ...agentAskFromPreferences(loadPreferences().prefs),
      seedOk: argv.includes("--seed"),
      printPromptOnly: argv.includes("--print-prompt"),
      noLaunch: argv.includes("--no-launch"),
      interactive,
      },
    );
  } finally { rl.close(); }
}

/**
 * `gov work <issue-ref>[,…]` wired to the real ports (gadf#479). The executor is `work-from-issues.ts`; everything
 * here is a function it calls: the org's tracker and vcs from the adapter registry, `gov project`'s creation, the
 * work flow itself (seed / join / launch) and `gov task` run inside the project folder.
 */
async function runStartFromIssues(
  tracker: ReturnType<typeof pickAdapter<"workTracker">>,
  config: ReturnType<typeof parseOrgConfig>,
  flowDeps: Parameters<typeof runWorkFlow>[0],
  naming: Pick<Parameters<typeof startFromIssues>[1], "refs" | "query" | "parent" | "pick">,
  argv: readonly string[],
  flagOf: (name: string) => string | undefined,
  agent: string | undefined,
  interactive: boolean,
): Promise<number> {
  const env = {
    tracker,
    vcs: pickAdapter(builtInProviders, "vcs", config.adapters.vcs),
    owner: config.githubOrg,
    govRepo: { owner: config.githubOrg, name: config.workspaceRepo },
    defaultCodeBranch: config.defaultCodeBranch,
  };
  const ownerField = flowDeps.config.ownerField ?? "organization";
  const name = flagOf("name");
  return startFromIssues({
    tracker,
    org: config.githubOrg,
    governedOwners: (b) => {
      const a = flowDeps.anchor.find({ owner: b.owner, ownerField, number: b.number }, config.workspaceRepo);
      return a ? [...a.assignees] : null;
    },
    canWriteBoard: flowDeps.canWriteBoard,
    createProject: (req) => createGovProject(env, req),
    boardReady: (made) => boardListsAnchor(env, made.created),
    openProject: async ({ boardNumber, seed, launch }) => {
      let projectDir: string | undefined;
      const code = await runWorkFlow(flowDeps, {
        projectPattern: `^PRJ-${boardNumber}-`,
        ...(agent ? { agent: agent as AgentKind } : {}),
        ...pickerSettingsFromPreferences(loadPreferences().prefs),
        ...agentAskFromPreferences(loadPreferences().prefs),
        seedOk: seed,
        noLaunch: !launch,
        interactive,
        onOutcome: (o) => { if (o.kind === "ready") projectDir = o.projectDir; },
      });
      return { code, ...(projectDir ? { projectDir } : {}) };
    },
    // `gov task` resolves its project from the folder it runs in — the project's workspace clone.
    runTask: async (projectDir, urls) => {
      const was = process.cwd();
      try { process.chdir(path.join(projectDir, config.workspaceRepo)); return await main(["task", urls.join(",")]); }
      finally { process.chdir(was); }
    },
    print: flowDeps.print,
    prompt: flowDeps.prompt,
  }, {
    ...naming,
    ...(name ? { name } : {}),
    yes: argv.includes("--yes"),
    noLaunch: argv.includes("--no-launch"),
    interactive,
  });
}

/** The usage line for a preferences subcommand, with the settings listed under it. */
function usageLines(usage: string, loaded: { file: string; prefs: Parameters<typeof formatPreferences>[0] }): number {
  process.stderr.write(`usage: ${usage}\n`);
  for (const l of formatPreferences(loaded.prefs, loaded.file)) process.stderr.write(`${l}\n`);
  return 2;
}

/** Route any command (setup / normal) — used by the menu. There is no plugin routing: `auth`, `creds`,
 *  the deploy verbs and the infra verbs belong to the other clients and are invoked directly
 *  (adr-three-clients, PRJ-43). */
export function runAny(argv: readonly string[]): Promise<number> | number {
  if (argv[0] === "setup") return runSetupCommand(argv);
  if (argv[0] === "project") return runProject(argv);
  return main(argv);
}

/** The command reference (git-help style): one-line description per command + optional usage args. */
// HELP_GROUPS / CMD_DESC / CMD_USAGE were retired 2026-09-23 for help-spec.ts: three hand-kept tables that no
// parser read, covering half the commands between them. One spec per command now feeds every surface.

/** All commands in reference order. */
export const helpCommandNames = (): string[] => COMMAND_SPECS.map((c) => c.name);

/** A command gov actually has — documented or not. `gov help <x>` for anything else is a usage error. */
export const isKnownCommand = (c: string): boolean => helpCommandNames().includes(c);

/**
 * HELP, FROM THE SPECS (help-spec.ts / help-render.ts) — Policy Owner, 2026-09-22/23.
 *
 * This used to be three hand-kept tables (HELP_GROUPS, CMD_DESC, CMD_USAGE) that no parser read: 13 of ~25
 * commands had a description, six had a usage line, none had an example. One source now feeds the overview,
 * every command's page, `-h`, the topics and `--json`, and a test refuses a command with no spec.
 */
export function helpLines(command?: string, opts: { short?: boolean; all?: boolean } = {}): string[] {
  if (!command) return overview(opts.all === true);
  const page = helpFor(command, opts.short ? { short: true } : {});
  if (page) return page;
  const near = didYouMean(command);
  return ["", `  gov: no command or topic '${command}'.`,
    ...(near.length ? [`  did you mean:  ${near.map((n) => `gov help ${n}`).join("   ·   ")}`] : []),
    "  `gov help` lists the commands.", ""];
}

/** Build + run the interactive main menu (no-args TTY). Async — routed from bin.ts. */
export async function runMainMenu(): Promise<number> {
  const ctx = { ...(await gatherMenuContext()), headerEvery: stringPref(loadPreferences().prefs, "display.menuHeader") === "always" };
  // fs/env/runGh moved into buildWorkDeps with the deps they served — the menu itself needs none of them.
  const workDeps = buildWorkDeps(ctx.user ?? null);

  const handlers: MenuHandlers = {
    runCommand: runAny,
    runWork: async (io) => {
      if (!workDeps) {
        // Orgs registered → choosing one is the fix, not setup (a walk, 2026-09-22).
        io.print((ctx.workspaceCount ?? 0) > 0
          ? "  No working org is active. Choose one: press o at the menu, or Admin → org → use."
          : "  No governance workspace resolved. Set one up first: `gov setup`, then `gov org add/use`.");
        return 1;
      }
      // The MENU owns the reader here, and it stays open for the whole loop — which is why a
      // second one inside the agent install lost the race on a real walk while the direct
      // `gov work` path happened to survive it. Whoever owns the terminal does the asking.
      // PROJECT context → Work continues THIS project, as the menu line says (a walk, 2026-09-22).
      const flowDeps = { ...workDeps, prompt: io.prompt, print: io.print, ask: io.ask };
      const current = ctx.mode === "project" && ctx.project ? ctx.project : undefined;
      // START FROM ISSUES, from the menu too (gadf#479): asked first, Enter keeps what Work always did. Offered only
      // when the org's work tracker can read issue references — the executor needs nothing else to begin.
      const home = resolveHomeConfig({});
      const tracker = typeof home === "number" ? null : pickAdapter(builtInProviders, "workTracker", home.config.adapters.workTracker);
      if (tracker?.parseItemRef && typeof home !== "number") {
        const how = await askWorkStart(io, current);
        if (how.kind === "back") return 0;
        if (how.kind === "issues") return runStartFromIssues(tracker, home.config, flowDeps, how.naming, [], () => undefined, undefined, true);
        if (!how.current) return runWorkFlow(flowDeps, { ...pickerSettingsFromPreferences(loadPreferences().prefs), ...agentAskFromPreferences(loadPreferences().prefs) });
      }
      return runWorkFlow(flowDeps,
        { ...(current ? { currentProject: current } : {}), ...pickerSettingsFromPreferences(loadPreferences().prefs), ...agentAskFromPreferences(loadPreferences().prefs) });
    },
    switchOrg: (org) => runAny(["org", "use", org]),
    listOrgs: () => { try { return createNodeRegistryStore().readHomes(); } catch { return []; } },
    // `myProjects` reads boards and asks nothing, so the asker it will never reach is a stub —
    // one that THROWS rather than returning "", because reaching it would mean a question was
    // asked somewhere that cannot ask, and that must be loud.
    listMyProjects: () => {
      try {
        return workDeps ? myProjects({ ...workDeps, ask: neverAsks }).map((p) => p.projectId) : [];
      } catch { return []; }
    },
  };
  return runMenu(ctx, handlers);
}


/**
 * The `gov-work` entry point. Returns a process exit code. `now` is injected (an
 * ISO-8601 instant) so the composition stays deterministic + testable.
 */
export function main(argv: readonly string[], now: string = new Date().toISOString()): number | Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) {
    process.stderr.write(`${parsed.error}\n`);
    return 2;
  }

  const fs = createNodeFs();

  // `prj bump-version <x.y.z>` maintains the PACKAGE (cwd), not a gov workspace —
  // runs before resolution.
  if (parsed.command === "bump-version") {
    const r = bumpVersion(fs, process.cwd(), parsed.positionals[0] ?? "");
    if (r.ok) {
      process.stdout.write(`bumped → ${r.version} (${r.written.join(", ")})\n`);
      return 0;
    }
    process.stderr.write(`${r.error}\n`);
    return r.code;
  }

  // `gov preferences` — YOUR settings: the one place a person changes how gov behaves for them (Policy Owner,
  // 2026-09-22). JSON carries no comments, so the listing is the documentation: every key, its value, whether
  // it is yours or gov's default, and one line on what it does.
  if (parsed.command === "preferences" || parsed.command === "prefs") {
    const sub = parsed.positionals[0] ?? "list";
    const loaded = loadPreferences((file) => process.stderr.write(`  created your preferences file at ${file}\n`));
    if (!loaded.file) {
      process.stderr.write("gov preferences: no organization on this machine yet — run `gov` first; it sets one up.\n");
      return 1;
    }
    if (sub === "path") { process.stdout.write(`${loaded.file}\n`); return 0; }
    if (sub === "list") { for (const l of formatPreferences(loaded.prefs, loaded.file, stdoutColor())) process.stdout.write(`${l}\n`); return 0; }

    const key = parsed.positionals[1];
    const spec = key ? specFor(key) : undefined;
    if (sub === "set" || sub === "reset") {
      if (!key) return usageLines(`gov preferences ${sub} <key>${sub === "set" ? " <value>" : ""}`, loaded);
      if (!spec) {
        process.stderr.write(`gov preferences: no setting '${key}'. \`gov preferences\` lists them.\n`);
        return 2;
      }
      if (sub === "reset") {
        savePreference(loaded.file, loaded.prefs, key, undefined);
        process.stdout.write(`  ${paint("✓", "mark", stdoutColor())} ${key} = ${String(spec.def ?? "—")}  (gov's default)\n`);
        return 0;
      }
      const typed = parsed.positionals.slice(2).join(" ");
      const got = coerce(spec, typed);
      if ("error" in got) { process.stderr.write(`gov preferences: ${got.error}\n`); return 2; }
      savePreference(loaded.file, loaded.prefs, key, got.value);
      process.stdout.write(`  ${paint("✓", "mark", stdoutColor())} ${key} = ${String(got.value ?? "—")}  (yours)\n`);
      return 0;
    }
    process.stderr.write(`gov preferences: unknown subcommand '${sub}' — list · set · reset · path\n`);
    return 2;
  }

  // `gov log` — find this machine's run logs (PRJ-121, 2026-09-23). One file per run is only useful if the
  // files can be found; a failure names a run's folder, and this is how you get back to it later.
  if (parsed.command === "log") {
    const ctx = runContext();
    // Before gov knows the person's GitHub login, runs are logged to `~/.gov/logs` (log.ts `runDirFor`), so
    // that is where `gov log` looks too — a log you cannot find is the same as no log. This command may ask
    // `gh` once for the name, which the logging path itself must never do.
    const who = ensureLogin(ctx);
    const root = ctx.workRoot && who ? logsRoot(ctx.workRoot, who) : path.join(os.homedir(), ".gov", "logs");
    const listFs = { list: (d: string): string[] => { try { return fsSync.readdirSync(d); } catch { return []; } } };
    const runs = selectRuns(listRuns(listFs, root), {
      ...(parsed.positionals[0] ? { runId: parsed.positionals[0] } : {}),
      ...(flagStr(parsed.flags, "project") ? { project: flagStr(parsed.flags, "project")! } : {}),
      last: "last" in parsed.flags,
      limit: Number(flagStr(parsed.flags, "limit") ?? 20),
    });
    // One run asked for by id, or `--last`: print WHERE it is, and its lines. Otherwise the list.
    if ((parsed.positionals[0] || "last" in parsed.flags) && runs[0]) {
      const dir = runs[0].dir;
      process.stdout.write(`  ${dir}\n`);
      for (const f of listFs.list(dir).filter((n) => n.endsWith(".log"))) {
        process.stdout.write(fsSync.readFileSync(path.join(dir, f), "utf8"));
      }
      return 0;
    }
    for (const line of formatRuns(runs)) process.stdout.write(`${line}\n`);
    if (runs.length) process.stdout.write("\n  one run:  gov log <run-id>   ·   the newest:  gov log --last\n");
    return 0;
  }

  // `gov deps` — report runtime prerequisites (git/gh); pre-resolve.
  // `deps` folded into `doctor` (PRJ-43, 2026-08-07): doctor already probes git and gh, so two verbs were
  // answering one question. Kept working, and it says where it went — a removed command that only prints
  // "unknown" costs whoever typed it next.
  if (parsed.command === "deps") {
    process.stderr.write("gov deps is now part of `gov doctor` — it reports the same prerequisites.\n  run:  gov doctor\n");
    return 2;
  }

  // `prj publish` — the pre-publish GATE (version-sync); never publishes by hand.
  if (parsed.command === "publish") {
    const gate = publishGate(fs, process.cwd());
    for (const line of formatPublishGate(gate)) process.stdout.write(`${line}\n`);
    return gate.ok ? 0 : 1;
  }

  // `gov upgrade --from <content-dir> [--apply]` — overlay-sync an adopter
  // workspace to the published content (dry-run by default). Without --from it's
  // the CLI self-update guidance.
  if (parsed.command === "upgrade") {
    const from = flagStr(parsed.flags, "from");
    // Content sync (fetch from the template, or --from a local dir) unless a
    // positional version was given (that's CLI self-update guidance).
    const contentSync = from !== undefined || "pr" in parsed.flags || "apply" in parsed.flags || "template" in parsed.flags || "ref" in parsed.flags || parsed.positionals.length === 0;
    if (contentSync) {
      const env = createNodeEnv();
      const govHomeOverride = flagStr(parsed.flags, "gov-home") ?? process.env.PRJ_GOV_HOME;
      let home: string;
      if (govHomeOverride) {
        home = path.resolve(expandTilde(govHomeOverride));
      } else {
        const resolved = prjResolveGov(env);
        if (!resolved.ok) {
          process.stderr.write(`${resolveFailureMessage(resolved)}\n`);
          return resolved.code;
        }
        home = resolved.home;
      }
      // THE CONTENT IS THIS GOV'S OWN BUILD (adoption walk #9): fetched at the commit gov was built from — never
      // `main` by default — and whatever arrives is checked against the build's content fingerprint before a byte
      // is written. A client and content from different builds are refused, naming both and the fix.
      let selected: ReturnType<typeof selectUpgradeContent>;
      try {
        selected = selectUpgradeContent(cliBuildIdentity(), {
          ...(from !== undefined ? { from: path.resolve(expandTilde(from)) } : {}),
          ...(flagStr(parsed.flags, "ref") !== undefined ? { ref: flagStr(parsed.flags, "ref") } : {}),
          ...(flagStr(parsed.flags, "template") !== undefined ? { template: flagStr(parsed.flags, "template") } : {}),
        }, (template, ref) => {
          process.stderr.write(`fetching content from ${template}@${ref} …\n`);
          return fetchTemplateContent(template, ref);
        });
      } catch (e) {
        process.stderr.write(`gov upgrade: ${(e as Error).message}\n`);
        return 1;
      }
      if (!selected.ok) {
        for (const line of selected.lines) process.stderr.write(`${line}\n`);
        return 1;
      }
      const { contentDir, cleanup } = selected;
      try {
        // ── RE-RENDER THE HARNESS FROM THE CLAUSES THIS UPGRADE WROTE (design §7) ───────────────────────────
        //
        // `gov upgrade` exists to put the framework's new clause text on disk. The resident block every agent
        // reads is COMPILED from that text, so without this the policies move forward and the rules in context
        // stay behind — the "reports success, changes nothing an agent sees" failure `gov sync` already had.
        //
        // `--pr` calls it through the port so the render lands in the commit that carries the clauses (a render
        // in a later commit, or in nobody's commit, is a pull request whose prose and whose rules disagree).
        // `--apply` calls it after the write. A dry run writes nothing and so renders nothing.
        //
        // THE MARKER IS RECORDED ONLY FOR `--apply`: that is the mode that puts the new rules into force in a
        // workspace somebody is working in, whose session read the old ones. `--pr` ratifies nothing yet.
        const compileRules = (withMarker: boolean) => (dir: string): readonly string[] => {
          const who = withMarker ? ensureLogin(runContext()) : null;
          const cfg = loadOrgConfigText(fs.readFile(path.join(dir, "org-config.yaml")) ?? "");
          const built = buildRulesAt(
            { fs, ...(who && cfg.agentWorkRoot ? { marker: { workRoot: cfg.agentWorkRoot, login: who, now: () => new Date() } } : {}) },
            { home: dir, defaultBranch: cfg.defaultBranch || "main", workingTree: true },
            "upgrade",
          );
          return built.failed
            ? ["  ⚠ the harness was NOT re-rendered — the new rule rows and the resident rules now disagree:", ...built.lines]
            : built.lines;
        };

        // The gov that applies a relocation is named in the workspace's record of it (framework/upgrade-moves.json).
        const cliVersion = readCliVersion();
        const govVersion = cliVersion === "?" ? {} : { govVersion: cliVersion };
        // THE INSTALLED WORKFLOWS (Q9): gov-checks.yml re-rendered as `gov check install` renders it for this gov repo —
        // the rules from its default branch — installing the gov that wrote it (or `--gov-package`).
        const upCfg = loadOrgConfigText(fs.readFile(path.join(home, "org-config.yaml")) ?? "");
        const gitRead = (repo: string, args: readonly string[]): string | null => tryRun("git", ["-C", repo, ...args]) ?? null;
        const renderGovChecks = (govPackage: string): string | null => {
          const loaded = loadCheckRuleSet(gitRead, home, defaultRef(gitRead, home, upCfg.defaultBranch || "main"));
          const r = renderForRepo(true, loaded, {
            home, defaultBranch: upCfg.defaultBranch || "main", defaultCodeBranch: upCfg.defaultCodeBranch, githubOrg: upCfg.githubOrg,
            workspaceRepo: upCfg.workspaceRepo, posture: null, govPackage,
            // The runner as governance.yaml says it AFTER this upgrade's migrations — read here, when the render runs.
            runner: readGovernance(home).ci,
          });
          return r.ok ? r.files[0]?.text ?? null : null;
        };
        const govPackage = flagStr(parsed.flags, "gov-package");
        const workflows = { renderGovChecks, ...(govPackage ? { govPackage } : {}) };
        const res = "pr" in parsed.flags
          ? runUpgradePr(contentDir, home, { branch: flagStr(parsed.flags, "branch"), compileRules: compileRules(false), ...govVersion, ...workflows })
          : runUpgradeSync(contentDir, home, { apply: "apply" in parsed.flags, ...govVersion, ...workflows });
        for (const line of res.lines) process.stdout.write(`${line}\n`);
        if (res.code === 0 && "apply" in parsed.flags && !("pr" in parsed.flags)) {
          for (const line of compileRules(true)(home)) process.stdout.write(`${line}\n`);
        }
        return res.code;
      } finally {
        cleanup();
      }
    }
    let cliVersion = "0.0.0";
    try {
      const pkg = fs.readFile(fileURLToPath(new URL("../../../package.json", import.meta.url)));
      if (pkg) cliVersion = (JSON.parse(pkg) as { version?: string }).version ?? "0.0.0";
    } catch {
      /* keep default */
    }
    // F55: the client's own update is `gov self-update`. The old `gov upgrade <version>` shows its plan, installs nothing.
    void cliVersion; void upgradePlan; void formatUpgradePlan;
    process.stdout.write(`gov upgrade <version> updates nothing now: the client is updated with  gov self-update ${parsed.positionals[0] ?? ""}`.trimEnd() + "\n");
    const code = selfUpdateCommand(parsed.positionals, { ...parsed.flags, "dry-run": true });
    return code === 0 ? 0 : 2;
  }

  const env = createNodeEnv();

  // `gov doctor` reports on the environment (incl. whether resolution works), so
  // it runs pre-resolve too.
  // `gov self-update [<version>] [--next|--latest] [--dry-run] [--yes] [--registry <url>]` (F55): a newer gov, installed
  // where this one was installed (self-update.ts). Needs no workspace: it runs anywhere.
  if (parsed.command === "self-update") return selfUpdateCommand(parsed.positionals, parsed.flags);

  if (parsed.command === "doctor") {
    const { resolve, cliVersion, gitPresent, gitIdentity, ghPresent, ghAuthed, ghScopes } = probeMachine(env, fs);
    const doctorHomeOverride = flagStr(parsed.flags, "gov-home") ?? process.env.PRJ_GOV_HOME;
    const home = doctorHomeOverride ? path.resolve(expandTilde(doctorHomeOverride)) : resolve.ok ? resolve.home : process.cwd();
    // The prerequisite report `deps` used to print — same probe, same per-OS install hints, now in the one
    // place a person looks when something is wrong.
    const depsReport = checkDeps((n) => tryRun(n, ["--version"]) !== undefined, process.platform);
    // The workspace's org-config, read ONCE: doctor reports the keys gov ignores in it, and the protection
    // probe needs it to know which repo and branch framework-specification.md §7.3 is about.
    const doctorCfgText = (!!doctorHomeOverride || resolve.ok) ? fs.readFile(path.join(home, "org-config.yaml")) : null;
    const doctorCfg = doctorCfgText ? loadOrgConfigText(doctorCfgText) : null;
    // GOV-FRM-448, checked instead of assumed (PRJ-121, 2026-09-27). Only when gh can be asked and the org
    // names its governance repo — otherwise there is no question, and a row about a fact nobody gathered is
    // worse than no row. The read itself distinguishes "no protection" from "gh could not tell me".
    const protection = ghAuthed && doctorCfg?.githubOrg && doctorCfg.workspaceRepo
      ? ((): { repo: string; branch: string; facts: ProtectionFacts | null; why?: string } => {
          const repo = `${doctorCfg.githubOrg}/${doctorCfg.workspaceRepo}`;
          const branch = doctorCfg.defaultBranch || "main";
          const read = readProtection(repo, branch);
          return { repo, branch, facts: read.facts, ...(read.why ? { why: read.why } : {}) };
        })()
      : undefined;
    // THE RULES, by the same plan `gov rules check` makes — counts from `summariseRuleSet`, read from the ratified
    // branch. Only in a workspace with a rule store; a facts error is no rows rather than a guess.
    const doctorRules = (!!doctorHomeOverride || resolve.ok) && gitPresent
      ? rulesFacts({ fs, git: (repo, args) => tryRun("git", ["-C", repo, ...args]) ?? null }, { home, defaultBranch: doctorCfg?.defaultBranch || "main" })
      : undefined;
    // THE ORG'S GITHUB APP — the same check `gov app check` runs, bounded so an offline machine is told
    // "cannot tell" in seconds rather than hanging. Not signed in is also cannot-tell: gov could not ask.
    const githubApp = doctorCfg?.githubOrg && doctorCfg.workspaceRepo
      ? ghAuthed
        ? appCheck(ghRunner("gov-work:cli:doctor", 15_000), {
            home, githubOrg: doctorCfg.githubOrg, orgSlugLower: doctorCfg.orgSlugLower,
            workspaceRepo: doctorCfg.workspaceRepo, defaultBranch: doctorCfg.defaultBranch,
          }, readGithubApp(doctorCfgText), {
            codeRepos: appCodeRepos(fs, home, doctorCfg, undefined, "gov-work:cli:doctor", 15_000)(),
          })
        : { verdict: "cannot-tell" as const, summary: "gh is not signed in, so GitHub could not be asked", lines: [] }
      : undefined;
    // THE CHECK WORKFLOWS — `gov check status` as one row: the governance repo and, on a project branch, its linked
    // code repos (the board through gh, bounded). Not signed in leaves the code repos cannot-tell, never ok.
    const checksInstall = (!!doctorHomeOverride || resolve.ok) && gitPresent && doctorCfg
      ? checksDiagnostic(checkStatusReport({}, {
          git: (repo, args) => tryRun("git", ["-C", repo, ...args]) ?? null,
          gh: () => null, env: process.env,
          readFile: (f) => fs.readFile(f), writeFile: () => { /* status never writes */ },
          scope: ghAuthed
            ? checkScopeDeps(fs, doctorCfg, "gov-work:cli:doctor", 15_000)
            : { ...checkScopeDeps(fs, doctorCfg, "gov-work:cli:doctor", 15_000), linkedRepos: () => ({ ok: false, reason: "gh is not signed in, so the board could not be read" }) },
        }, {
          home, defaultBranch: doctorCfg.defaultBranch || "main", defaultCodeBranch: doctorCfg.defaultCodeBranch,
          githubOrg: doctorCfg.githubOrg, workspaceRepo: doctorCfg.workspaceRepo, agentWorkRoot: doctorCfg.agentWorkRoot, posture: null,
          runner: readGovernance(home).ci,
        }))
      : undefined;
    const report = doctor({
      ...(checksInstall ? { checksInstall } : {}),
      ...(githubApp ? { githubApp } : {}),
      gitPresent,
      ghPresent,
      ghAuthenticated: ghAuthed,
      ghScopes,
      gitIdentity,
      resolve,
      activeOrg: env.readActiveOrg(),
      registeredOrgs: (() => { try { return createNodeRegistryStore().readHomes().map((h) => h.org); } catch { return []; } })(),
      cliVersion,
      // Only a WORKSPACE has a content VERSION. With none resolved, `home` is just the cwd (see staleArtifactsIn).
      workspaceChecked: !!doctorHomeOverride || resolve.ok,
      contentVersion: (!!doctorHomeOverride || resolve.ok) ? (fs.readFile(path.join(home, "VERSION"))?.trim() ?? null) : undefined,
      // Only a WORKSPACE has old-world artifacts to retire. With none resolved, `home` is just the cwd — on a
      // fresh machine the adopter's home dir, holding the install.sh our own install command saved there.
      contentLayout: contentLayoutOf((rel) => fs.pathExists(path.join(home, rel))),
      staleArtifacts: staleArtifactsIn(!!doctorHomeOverride || resolve.ok, (rel) => fs.pathExists(path.join(home, rel))),
      orgConfigText: doctorCfgText,
      // The governance choices and the schema org-config is checked against — only beside an org-config, so a
      // directory that is not a workspace gets no rows about files it was never meant to have.
      ...(doctorCfgText !== null ? {
        governanceText: fs.readFile(path.join(home, GOVERNANCE_PATH)),
        orgConfigSchemaText: fs.readFile(path.join(home, ORG_CONFIG_SCHEMA_PATH)),
      } : {}),
      // The role list and CODEOWNERS, read only where a workspace was examined (as org-config is).
      ...((!!doctorHomeOverride || resolve.ok) ? {
        roleListText: fs.readFile(path.join(home, ROLE_LIST_PATH)),
        codeownersText: fs.readFile(path.join(home, "CODEOWNERS")),
        lifecycleText: fs.readFile(path.join(home, LIFECYCLE_POLICY_PATH)),
        projectFiles: (tryRun("git", ["-C", home, "ls-files", "projects"]) ?? "").split("\n").filter(Boolean),
      } : {}),
      ...(protection ? { protection } : {}),
      ...(doctorRules && !("error" in doctorRules) ? { rules: doctorRules } : {}),
      // Evidence (spec 02): file look-ups only — doctor never starts the paid module.
      evidence: evidenceDoctorRow({ found: discoverModule({ env: process.env }) }),
      // The set-up breadcrumb (#391) — the trail, never the code.
      setupTrail: setupTrailDiagnostic(loadSetupState()),
    });
    // F239 (2026-12-11): `--fix` does not print the full report first — the installer hands over to it, and the
    // person reads steps 3–6, not a diagnostic table. `gov doctor` alone still prints it.
    if (!parsed.flags["fix"]) for (const line of formatDoctorReport(report, stdoutColor())) process.stdout.write(`${line}\n`);

    // `--fix` (#186): act on the report instead of leaving the reader to translate
    // hints into commands for a package manager they may not have. Interactive by
    // default — each command is shown and consented to before it runs; `--yes` is
    // for unattended use (CI, a provisioning script).
    if (parsed.flags["fix"]) {
      // /etc/os-release is the only reliable way to tell Fedora from Rocky, and they
      // need different plans despite sharing `dnf`.
      const osId = readOsId();
      const plan = planFixes(
        { gitPresent, ghPresent, ghAuthenticated: ghAuthed, platform: process.platform, osId, ghScopes, gitIdentity },
        detectPackageManager((n) => tryRun(n, ["--version"]) !== undefined),
      );
      // STEPS 3–6, ONE SHAPE (PRJ-121 F239, Policy Owner rulings 2026-12-11). Each is a `Step N — action` heading, its
      // sub-steps, a ✓ and a rule, as install.sh prints steps 1–2. Consent is asked ONCE (ruling A): every command is
      // listed under its step number first, so the one yes is informed, and a stray Enter (default N) changes nothing.
      const color = stdoutColor();
      const out = (l: string): void => { process.stdout.write(`${l}\n`); };
      const stepsOf = (n: string): FixStep[] => plan.steps.filter((s) => machineStepOf(s.fixes) === n);
      const presentStep = (st: (typeof MACHINE_STEPS)[number]): void => {
        for (const l of stepHeading(st.n, st.text, color)) out(l);
        out(reporter(color).ok(`${st.present} ${paint("(already present)", "dim", color)}`));
        out(stepEnding(st.n));
      };
      if (!plan.steps.length) {
        for (const st of MACHINE_STEPS) presentStep(st);
        for (const m of plan.manual) out(reporter(color).warn(m));
        return report.ok ? 0 : 1;
      }
      out("");
      out("  gov will run:");
      for (const st of MACHINE_STEPS) {
        const mine = stepsOf(st.n);
        if (!mine.length) { out(`    Step ${st.n} \u2014 ${st.text}: already done`); continue; }
        out(`    Step ${st.n} \u2014 ${st.text}:`);
        for (const fs_ of mine) out(`      ${renderCommand(fs_)}`);
      }
      for (const m of plan.manual) out(reporter(color).warn(m));

      const assumeYes = Boolean(parsed.flags["yes"]);
      // A SYNCHRONOUS prompt, not readline: main() is sync by design (it returns an
      // exit code, and every other command is pure over injected IO). Reading stdin
      // directly keeps that contract rather than making the whole entry point async
      // for one interactive branch.
      //
      // EAGAIN IS NOT AN ANSWER. Node leaves a terminal fd non-blocking, so the very
      // first `readSync` usually throws EAGAIN — there is nothing typed yet, because
      // the human has not had time to type it. Treating that as an empty reply meant
      // the consent gate answered itself "no" the instant it was printed, and the
      // installer reported "Nothing was changed" to someone who never got to press a
      // key. It retries until there is something to read.
      //
      // Only a genuinely unreadable stdin returns null, and the caller must then say
      // so rather than assume either answer.
      const askSync = (q: string): string | null => {
        process.stdout.write(q);
        const buf = Buffer.alloc(256);
        const deadline = Date.now() + 10 * 60_000;      // a person, not a timeout
        for (;;) {
          try {
            const n = fsSync.readSync(0, buf, 0, buf.length, null);
            if (n === 0) return null;                   // EOF: stdin closed, no answer coming
            return buf.toString("utf8", 0, n).trim().toLowerCase();
          } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (code !== "EAGAIN" && code !== "EWOULDBLOCK") return null;
            if (Date.now() > deadline) return null;
            // Nothing typed yet. Sleep synchronously — a busy loop on a terminal is
            // a hot CPU for no reason, and Atomics.wait is the only way to pause a
            // synchronous function without spawning something.
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
          }
        }
      };

      // Elevation facts, gathered once: `process.getuid` is undefined on Windows,
      // where the whole question does not arise.
      const amRoot = typeof process.getuid === "function" && process.getuid() === 0;
      const haveSudo = tryRun("sudo", ["--version"]) !== undefined;
      // Can we actually elevate, or only invoke the command? `sudo -n true` answers
      // without prompting: it succeeds for a passwordless sudoer and fails both for
      // someone who must type a password and for someone with no rights at all.
      const sudoNoPassword = haveSudo && ((): boolean => {
        // Silent on purpose: `sudo: a password is required` on stderr IS the answer,
        // not an error to show the reader in the middle of a plan.
        return okProcess("sudo", ["-n", "true"], { pgm: "gov-work:cli:main" });
      })();
      const needElevation = plan.steps.some((s) => s.sudo) && !amRoot;
      // Say what the plan will ASK OF THEM before the first command, not after a
      // wall of sudo's own error text. Installing git and gh is a change to the
      // machine, and on Linux that is an administrator's act — the adopter who does
      // not have those rights should learn it here, in a sentence, not from
      // "sudo: a password is required".
      if (needElevation && !sudoNoPassword) {
        process.stdout.write(
          !haveSudo
            ? "\n  Note: installing git or gh changes the system, and `sudo` is not available here.\n" +
              "  Ask whoever administers this machine to install them, or install them yourself.\n"
            : assumeYes
              ? "\n  Note: installing git or gh needs administrator rights, and --yes cannot type a\n" +
                "  password. Re-run `gov doctor --fix` without --yes, or ask your administrator.\n"
              : "\n  Note: installing git or gh needs administrator rights — you will be asked for\n" +
                "  your password. If you do not have those rights, ask whoever administers this\n" +
                "  machine; nothing else in gov needs them.\n",
        );
      }
      // Unattended AND unable to elevate: emitting sudo's own failure for every step
      // teaches nothing. Say it once, above, and do the steps that need no rights.
      const skipElevated = needElevation && assumeYes && !sudoNoPassword;
      // ONE gate, before anything runs, defaulting to NO.
      //
      // Asking per command made the reader agree four times to a plan they had
      // already been shown, and each prompt arrived after the previous command's
      // output had scrolled the plan away. One informed yes is better consent than
      // four uninformed ones — and defaulting to N means a stray Enter changes
      // nothing on their machine.
      if (!assumeYes) {
        const go = askSync(`\n${actLine("Do you want to continue (y/N)? ", color)}`);
        if (go === null) {
          // Never invent an answer. Silence here is our failure to ask, not their
          // refusal, and reporting it as "you said no" is how a working install
          // ends looking like an abandoned one.
          process.stdout.write("\n\nCould not read your answer — this terminal is not accepting input.\n" +
                               "Nothing was changed. Run `gov doctor --fix` directly, or run the commands above yourself.\n");
          return 1;
        }
        if (go !== "y" && go !== "yes") {
          process.stdout.write("\nNothing was changed. The commands above are safe to run yourself.\n");
          return report.ok ? 0 : 1;
        }
      }
      let ran = 0, failed = 0;
      const broken = new Set<string>();
      // The step being printed, and the ones already printed: a step with nothing to do is shown (✓ already present)
      // in its place in the sequence, so 3, 4, 5, 6 always read in order.
      let openStep: string | null = null;
      const shown = new Set<string>();
      const enter = (n: string | undefined): void => {
        if (!n || openStep === n) return;
        if (openStep) out(stepEnding(openStep));
        openStep = null;
        for (const st of MACHINE_STEPS) {
          if (st.n === n) break;
          if (!shown.has(st.n)) { shown.add(st.n); presentStep(st); }
        }
        const st = MACHINE_STEPS.find((x) => x.n === n)!;
        shown.add(n);
        for (const l of stepHeading(st.n, st.text, color)) out(l);
        openStep = n;
      };
      const DONE: Readonly<Record<string, string>> = {
        "git": "git installed", "gh repo": "GitHub's package repository added", "gh": "gh installed",
        "gh auth": "signed in to GitHub", "gh scopes": "gov's GitHub permissions granted",
      };
      {
        for (const step of plan.steps) {
          enter(machineStepOf(step.fixes));
          const unmet = step.dependsOn?.filter((d) => broken.has(d)) ?? [];
          if (unmet.length) {
            process.stdout.write(`\n  skipped: ${step.what}\n    (it needs ${unmet.map((u) => `"${u}"`).join(" and ")}, which did not succeed)\n`);
            broken.add(step.fixes);
            continue;
          }
          const elevationBlocked = step.sudo && !amRoot && skipElevated;
          if (elevationBlocked) {
            process.stdout.write(`\n  skipped: ${step.what}\n    (needs administrator rights — see the note above)\n`);
            broken.add(step.fixes);
            continue;
          }
          // `--yes` means "do not ask me", which cannot include a step whose whole
          // purpose is to ask: `gh auth login` opens a browser and waits. In
          // unattended use it would hang forever with no one at the terminal. Name
          // it as the human's remaining job instead.
          if (assumeYes && step.interactive && step.fixes !== "git identity") {
            process.stdout.write(`\n  ${step.what}\n    needs you — run it yourself:  ${renderCommand(step)}\n`);
            broken.add(step.fixes);
            continue;
          }
          // The identity step has no canned command: its VALUES are the point, and the
          // best source is the GitHub account the sign-in just proved. Ask, defaulting
          // to that — after the login, so the defaults exist.
          if (step.fixes === "git identity") {
            // Headed like every other step (by `enter` above): the one step that asks two questions never arrives unannounced.
            out(`  ${step.what}`);
            const ghName = tryRun("gh", ["api", "user", "--jq", ".name // empty"]) ?? "";
            const ghLogin = tryRun("gh", ["api", "user", "--jq", ".login // empty"]) ?? "";
            const ghId = tryRun("gh", ["api", "user", "--jq", ".id // empty"]) ?? "";
            const ghEmail = tryRun("gh", ["api", "user", "--jq", ".email // empty"]) ?? "";
            // GitHub hides most people's address. The noreply form is what GitHub
            // itself recommends and what its web edits use, so commits still attribute.
            const defEmail = ghEmail || (ghId && ghLogin ? `${ghId}+${ghLogin}@users.noreply.github.com` : "");
            const defName = ghName || ghLogin;
            // ASK AGAIN rather than give up (#192). An empty name or a mistyped
            // address is a slip, not a decision to abandon the setup — and the only
            // way out that belongs to the user is Ctrl-C, which they already know.
            // Bounded, because against a closed stdin "ask again" is a hang.
            const askUntil = (label: string, def: string, ok: (v: string) => string | null): string | null => {
              for (let i = 0; i < 5; i++) {
                const raw = askSync(`    ${label}${def ? ` [${def}]` : ""}: `);
                if (raw === null) return null;                 // no stdin: not a refusal, an absence
                const v = (raw || def).trim();
                const problem = ok(v);
                if (!problem) return v;
                process.stdout.write(`    ✗ ${problem}\n`);
              }
              return null;
            };
            const finalName = askUntil("Your name for git commits", defName,
              (v) => (v ? null : "git will not commit without a name."));
            const finalEmail = finalName === null ? null : askUntil("Your email for git commits", defEmail,
              (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : `'${v}' does not look like an email address (name@example.com).`));
            if (!finalName || !finalEmail) {
              failed++; broken.add(step.fixes);
              process.stdout.write("  ✗ skipped — git needs both a name and an email. Set them yourself with:\n" +
                                   "      git config --global user.name  \"Your Name\"\n" +
                                   "      git config --global user.email \"you@your-org\"\n");
              continue;
            }
            const okName = runInteractive("git", ["config", "--global", "user.name", finalName], { pgm: "gov-work:cli:main", fn: "git-identity" }) === 0;
            const okMail = runInteractive("git", ["config", "--global", "user.email", finalEmail], { pgm: "gov-work:cli:main", fn: "git-identity" }) === 0;
            if (okName && okMail) {
              ran++;
              out(reporter(color).ok(`git will sign your commits as ${finalName} <${finalEmail}>`));
            }
            else { failed++; broken.add(step.fixes); process.stdout.write("  ✗ could not write your git config\n"); }
            continue;
          }
          // The run reads as the list did: under its Step N heading, the command it runs, then a ✓.
          out(reporter(color).step(renderCommand(step)));
          // sudo is prepended only here, where the user has just seen and accepted the
          // exact line — never silently inside the plan. Two environments make the
          // naive prefix wrong: a container running as root has no `sudo` and does
          // not need one, and a locked-down machine has neither. Say which, rather
          // than failing with an exit code the reader cannot interpret.
          const needsElevation = step.sudo && !amRoot;
          if (needsElevation && !haveSudo) {
            failed++;
            process.stdout.write("  ✗ needs administrator rights, and `sudo` is not installed here.\n" +
                                 "    Run the command above as an administrator, then re-run `gov doctor`.\n");
            continue;
          }
          const [bin, ...rest] = needsElevation ? ["sudo", ...step.command] : [...step.command];
          const r = { status: runInteractive(bin!, rest, { pgm: "gov-work:cli:main", fn: "doctor-fix-step", meta: { step: step.what } }) };
          if (r.status === 0) {
            ran++;
            // WINGET WRITES THE NEW DIRECTORY TO THE REGISTRY, NOT TO gov's PROCESS (plan 04 T12). Without this the
            // re-check below cannot find the git or gh it just installed, and the step would read as not done.
            if (process.platform === "win32" && step.command[0] === "winget") {
              for (const key of ["HKCU\\Environment", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"]) {
                const reg = parseRegQueryPath(tryRun("reg", ["query", key, "/v", "Path"]) ?? "");
                if (reg) process.env.PATH = mergeWindowsPath(process.env.PATH ?? "", reg, process.env);
              }
            }
            out(reporter(color).ok(DONE[step.fixes] ?? "done"));
          }
          else {
            failed++;
            broken.add(step.fixes);
            const why = `exit ${r.status}`;   // the runner logs the stderr tail; the screen gets the code
            const perUser = wingetFailureLines(step, r.status);   // no per-user installer: say what an admin runs
            if (perUser) for (const l of perUser) process.stdout.write(`${l}\n`);
            else process.stdout.write(`  ✗ failed — ${why}\n`);
          }
        }
      }
      if (openStep) out(stepEnding(openStep, !broken.has(openStep)));
      for (const st of MACHINE_STEPS) if (!shown.has(st.n)) presentStep(st);
      void ran;
      return failed ? 1 : 0;
    }

    // Only when something IS missing: a healthy machine does not need install instructions, and a report
    // that prints them anyway trains the reader to skim past the part that matters.
    if (!depsReport.ok) {
      process.stdout.write("\n");
      for (const line of formatDepsReport(depsReport)) process.stdout.write(`${line}\n`);
      process.stdout.write("\n  or let gov do it:  gov doctor --fix\n");
    }
    return report.ok && depsReport.ok ? 0 : 1;
  }

  // `prj org …` runs BEFORE resolution — it's the bootstrap that makes resolution
  // work (registering a gov home / selecting the active org).
  if (parsed.command === "org") {
    const orgResult = routeOrg(parsed.positionals, parsed.flags, { store: createNodeRegistryStore(), govConfigAt: (p) => env.govConfigAt(p), diagnoseConfigAt: (p) => env.diagnoseConfigAt!(p) });
    for (const line of orgResult.lines) process.stdout.write(`${line}\n`);
    return orgResult.code;
  }

  // Resolve the gov workspace (the gov home for seed, the project clone otherwise).
  // `--gov-home <path>` / $PRJ_GOV_HOME target an EXPLICIT gov workspace and skip
  // the registry/resolver (for testing, CI, or a throwaway workspace). Unlike the
  // bash `$ADF_WORKSPACE` this is a per-invocation flag, so it can't stale-misdirect.
  const govHomeOverride = flagStr(parsed.flags, "gov-home") ?? process.env.PRJ_GOV_HOME;
  let home: string;
  if (govHomeOverride) {
    home = path.resolve(expandTilde(govHomeOverride));
  } else {
    const resolved = prjResolveGov(env);
    if (!resolved.ok) {
      process.stderr.write(`${resolveFailureMessage(resolved)}\n`);
      return resolved.code;
    }
    home = resolved.home;
  }

  const cfgText = fs.readFile(path.join(home, "org-config.yaml"));
  if (cfgText === null) {
    process.stderr.write(`prj: no org-config.yaml at ${home}\n`);
    return 1;
  }
  const config = loadOrgConfigText(cfgText);
  // CHECKED AT LOAD against the schema gov was built with (org-config split, 2026-10-06): one line, on stderr, and
  // never a reason to stop — the keys gov did read are unaffected. `gov doctor` gives the detail.
  for (const line of orgConfigLoadNotes(config.keyReport)) process.stderr.write(`${line}\n`);
  setEvidenceFor(home, config.githubOrg);

  // `gov check run|install` — the rule model's check engine (W6). `run` is what the rendered workflow calls in CI.
  if (parsed.command === "check") {
    const gh: Gh = (args, input) => tryRunProcess("gh", args, { pgm: "gov-work:cli:check", fn: "gh", ...(input === undefined ? {} : { input }) }) ?? null;
    const r = checkCommand(parsed.positionals, parsed.flags, {
      git: (repo, args) => tryRun("git", ["-C", repo, ...args]) ?? null,
      gh, toolOnPath,
      env: process.env,
      readFile: (f) => fs.readFile(f),
      writeFile: (f, t) => fs.writeFile(f, t),
      scope: checkScopeDeps(fs, config, "gov-work:cli:check"),
      executor: createNodeActionExecutor(),
    }, {
      home, defaultBranch: config.defaultBranch, defaultCodeBranch: config.defaultCodeBranch, agentWorkRoot: config.agentWorkRoot,
      githubOrg: config.githubOrg, workspaceRepo: config.workspaceRepo, posture: readPosture(fs.readFile(path.join(home, GOVERNANCE_PATH))).posture,
      runner: readGovernance(home).ci,
    });
    for (const line of r.lines) process.stdout.write(`${line}\n`);
    return r.code;
  }

  // `gov validate` — run the governance validate suite on the resolved workspace.
  if (parsed.command === "validate") {
    const files = (tryRun("git", ["-C", home, "ls-files"]) ?? "").split("\n").filter(Boolean);
    // The comparison point for the rules' changeset checks below. `--base` overrides it; the merge-base with the
    // default branch is the sensible default on a project branch.
    const base = flagStr(parsed.flags, "base") ?? "main";
    const mergeBase = tryRun("git", ["-C", home, "merge-base", "HEAD", base]) ?? base;
    // The branch, for a `kind=naming subject=branch` clause. Absent means unknowable, which the check reports as
    // a warning rather than treating as a violation.
    const branchNow = tryRun("git", ["-C", home, "rev-parse", "--abbrev-ref", "HEAD"])?.trim();
    const r = runSuite({ fs, repoRoot: home, files });

    // THE RULES' CHANGESET CHECKS — the second group (PRJ-121, 2026-09-28; rule model 2026-10-06).
    //
    // The predicates the ratified rule rows bind to `vcs.gov-repo · pull_request`, previewed on this changeset —
    // the same runner `gov check run` uses on the pull request itself. The rows are read from the DEFAULT branch
    // and the changeset from `base…HEAD`, so a branch cannot weaken the rule that judges it — see
    // diff-check-io.ts. COMMITTED work only: `git show <ref>:<path>` needs a ref, and what a pull request
    // contains is commits. The validators above still see the working tree.
    const policy = policyChecks(
      { git: (repo, args) => tryRun("git", ["-C", repo, ...args]) ?? null },
      { repo: home, ref: config.defaultBranch, base: mergeBase, head: "HEAD", ...(branchNow ? { branch: branchNow } : {}) },
    );

    if (r.ok && policy.ok) {
      process.stdout.write("validate: PASS (all validators)\n");
      // Warnings are printed on a PASS too: a check that could not run is the one thing a green report must
      // never hide — that is the state this whole group of diagnostics exists to end.
      for (const line of formatDiffChecks(policy)) process.stdout.write(`${line}\n`);
      return 0;
    }
    process.stdout.write("validate: FAIL\n");
    for (const f of r.failures) process.stdout.write(`  - ${f}\n`);
    for (const line of formatDiffChecks(policy)) process.stdout.write(`${line}\n`);
    return 1;
  }

  // CLI ↔ content version guard (preflight): a MAJOR-behind CLI must not operate
  // on newer content — it may misread the layout. Smaller gaps just warn.
  {
    let cliVersion = "0.0.0";
    try {
      const pkg = fs.readFile(fileURLToPath(new URL("../../../package.json", import.meta.url)));
      if (pkg) cliVersion = (JSON.parse(pkg) as { version?: string }).version ?? "0.0.0";
    } catch {
      /* keep default */
    }
    const compat = checkVersionCompat(cliVersion, fs.readFile(path.join(home, "VERSION"))?.trim() ?? null);
    if (!compat.ok) {
      process.stderr.write(`${compat.message}\n`);
      return 1;
    }
    if (compat.status === "cli-behind" || compat.status === "content-behind") {
      process.stderr.write(`gov: ${compat.message}\n`);
    }
  }

  // Capture (don't inherit) stderr so best-effort gh failures — e.g. an
  // unsupported board op — don't spew gh's usage text to the terminal.
  const runGh: RunGh = retryTransient((args) => runProcess("gh", args, { pgm: "gov-work:cli:main", fn: "gh" }));
  const vcs = createGitVcs();
  const seededBy = tryRun("git", ["-C", home, "config", "user.email"]) ?? "";
  const name = tryRun("git", ["-C", home, "config", "user.name"]);
  // THE CACHE IS A FALLBACK, NOT AN OPTIMISATION (2026-09-30). `ctx.login` was a live `gh api user` with nothing
  // behind it, and it is half the key the rules-pending marker is stored under — so being offline, signed out or
  // rate-limited silently disabled that gate. A login already gets cached for the log path; reading it here costs
  // nothing and turns the common failures into non-events. When both miss, `route` refuses rather than proceeds.
  const login = tryRun("gh", ["api", "user", "--jq", ".login"]) ?? cachedLogin(config.orgSlugLower) ?? undefined;

  const ctx: CliContext = {
    config,
    home,
    today: now.slice(0, 10),
    seededBy,
    login,
    identity: name || seededBy ? { name, email: seededBy || undefined } : undefined,
    board: createGhBoard(runGh),
    vcs,
    fs,
    issues: createGhIssues(runGh),
    workTracker: createGithubBoardWriter(runGh),
    // The full WorkTrackerPort, chosen by `adapters: work_tracker` in org-config.yaml through the registry (Q15).
    // Built when a verb asks for it, so an unknown id fails that verb — with the id named — and nothing else.
    tracker: () => pickAdapter(builtInProviders, "workTracker", config.adapters.workTracker, { gh: ghRunFrom(runGh) }),
    // The code host, the same way (`adapters: vcs`). `gov intent` opens its change request through it.
    vcsHost: () => pickAdapter(builtInProviders, "vcs", config.adapters.vcs, { gh: ghRunFrom(runGh) }),
    // `gov autorun` (spec 03 §3): the same ports, local git, gov work's kickoff for a headless agent, and a lock and
    // worktrees in this person's state dir (beside their logs; ~/.gov/state when no work root is known yet).
    autorun: async (flags) => {
      const started = new Date();
      const rc = runContext();
      const who = login ?? rc.login ?? "unknown";
      const sdir = rc.workRoot ? personStateDir(rc.workRoot, who) : path.join(os.homedir(), ".gov", "state");
      return autorunCommand(flags, {
        vcs, fs, git: (repo, args) => tryRun("git", ["-C", repo, ...args]) ?? null,
        host: pickAdapter(builtInProviders, "vcs", config.adapters.vcs, { gh: ghRunFrom(runGh) }),
        tracker: pickAdapter(builtInProviders, "workTracker", config.adapters.workTracker, { gh: ghRunFrom(runGh) }),
        home, githubOrg: config.githubOrg, workspaceRepo: config.workspaceRepo, defaultBranch: config.defaultBranch || "main",
        login: login ?? "", stateDir: sdir,
        lockFs: {
          createExclusive: (p, text) => {
            fsSync.mkdirSync(path.dirname(p), { recursive: true });
            try { fsSync.writeFileSync(p, text, { flag: "wx" }); return true; } catch (e) {
              if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
              throw e;
            }
          },
          read: (p) => { try { return fsSync.readFileSync(p, "utf8"); } catch { return null; } },
          remove: (p) => { try { fsSync.rmSync(p, { force: true }); } catch { /* gone already */ } },
        },
        now: () => new Date(), runId: `${recordStamp(started)}-${newRunId()}`, today: now.slice(0, 10),
        headlessExec: HEADLESS_EXEC,
        kickoff: (project) => kickoffPrompt(project, { workspaceRepo: config.workspaceRepo, govHome: home }),
      });
    },
    anchor: createGhAnchor(runGh),
    pulls: createGhPulls(runGh),
    projects: createGhProjects(runGh),
    cloneRepo: makeCloneRepo(vcs, { rmDir: (d) => fs.rm(d) }),
    repoStanding,
    hasTool: (cmd: string) => tryRun(cmd, ["--version"]) !== undefined,
    approvedAgents: () => parseAuthorizedAgents(fs.readFile(path.join(home, GOVERNANCE_PATH))),
    /**
     * Install, then offer the sign-in (#196, Q5). gov orchestrates; the vendor
     * authenticates — the `gh auth login` shape, including its browser fallback.
     * Every command is shown before it runs, because approval means the org agreed
     * to the tool, not that the person at the keyboard agreed to this moment.
     */
    // `agent install` is handled in bin.ts, next to `work`, because it prompts and spawns.

    /**
     * `approve` raises a pull request. It does not edit the policy: the approved
     * list is C01 (build-specification.md §3.1) and belongs to the Infrastructure Owner, not to whoever
     * typed the command — the same reason `gov knowledge` exists.
     */
    proposeAgentApproval: (id) => [
      `Proposing ${id} for your organization's approved list.`,
      "",
      "  This is a policy change, so it goes to whoever owns",
      "  org-config.yaml (authorized_agents) — not straight into the file.",
      "",
      `  gov knowledge propose approve-agent-${id}`,
      `  …edit the approved_agents block, then:`,
      `  gov knowledge submit approve-agent-${id}`,
    ],
    // Consent, then record. The prompt is what makes the mapping a decision; writing
    // it is what makes it reviewable. Neither needs a human to retype what the
    // preflight already worked out (#194).
    noteRepoOverrides: (proposed) => { pendingRepoOverrides = proposed; },
    // C01 authorization — write-access to the GitHub Project (viewerCanUpdate), the SoT for authority
    // (`prj manage assign`). The lifecycle ops now call this unconditionally, so wiring it here is what
    // makes the CLI enforce it. Only "false" denies; a null/errored probe does NOT silently authorize —
    // fail closed unless GitHub explicitly says the viewer can update.
    authorize: (ref) =>
      tryRun("gh", ["api", "graphql", "-f", "query=query($o:String!,$n:Int!){organization(login:$o){projectV2(number:$n){viewerCanUpdate}}}", "-F", `o=${config.githubOrg}`, "-F", `n=${ref.number}`, "--jq", ".data.organization.projectV2.viewerCanUpdate"]) === "true",
    gate: () => runSuite({ fs, repoRoot: home, files: (tryRun("git", ["-C", home, "ls-files"]) ?? "").split("\n").filter(Boolean) }),
    // READING GOVERNANCE FROM THE DEFAULT BRANCH, from inside the project worktree. The worktree and the
    // governance clone are one repository, so `git show <default>:<path>` reaches the ratified text with no
    // second clone and no network — the same mechanism the governance snapshot uses. Without this port the
    // organization's `when=verb:...` checks are never found, which reads exactly like a workspace that has none:
    // so it is wired here rather than left optional in practice.
    git: (repo, args) => tryRun("git", ["-C", repo, ...args]) ?? null,
    // THE ONE PLACE gov WRITES A REPOSITORY RULE (GOV-FRM-447) — `gov repo protect`. Unlike `runGh`, it
    // carries a BODY, because `PUT branches/<branch>/protection` needs nested objects and explicit nulls that
    // no pile of `gh api -f` flags expresses without guessing. NOT retried: `retryTransient` re-runs a call,
    // and re-running a write on a bare `EOF` — where gov cannot tell whether the first one landed — is how a
    // rule gets applied twice or half. The verb re-reads the branch afterwards instead, which is a better
    // answer than a retry: it finds out what actually happened.
    ghApi: (args, body) =>
      runProcess("gh", [...args], { pgm: "gov-work:cli:main", fn: "gh-api", ...(body === undefined ? {} : { input: body }) }),
    // THE STAMP THAT MAKES A MERGE RECONSTRUCTABLE (design §10.10). Read from the resolved workspace, because
    // the rendered harness there is what the agent had in context — not from the code repo the task touched.
    governanceStamp: () => {
      const got = gatherGovernanceFacts(fs, home, readCliVersion());
      return got.facts ? { lines: stampLines(got.facts) } : { error: got.error ?? "the facts could not be read" };
    },
    /**
     * `gh pr edit` on the task branch's pull request, run from inside the repository directory.
     *
     * READ THEN WRITE, and the read is what makes it safe: `--body` REPLACES the whole body, so the current one
     * is fetched and the stamp merged into it by `withStamp`, which replaces any block already there. Writing
     * the stamp alone would delete whatever the author (or the reviewer) had written — a merge that silently
     * erases a pull request description is a far worse outcome than an unstamped one.
     *
     * Every failure is "failed" or "no-pr", never an exception: the merge has already landed.
     */
    stampPullRequest: (repoDir, head, lines) => {
      const current = ((): string | null => {
        const out = tryRunProcess("gh", ["pr", "view", head, "--json", "body", "-q", ".body"], { cwd: repoDir, pgm: "gov-work:cli:main", fn: "stamp-pr-read" });
        return out === undefined ? null : out;
      })();
      if (current === null) return "no-pr";
      return okProcess("gh", ["pr", "edit", head, "--body", withStamp(current, lines)], { cwd: repoDir, pgm: "gov-work:cli:main", fn: "stamp-pr" })
        ? "stamped"
        : "failed";
    },
    now: () => new Date(),
    log: (m) => process.stderr.write(`${m}\n`),
  };

  // PREFLIGHT (NEED/GAP): before a route-dispatched command runs, check gov-work's OWN two
  // requirements — a git commit identity and an authenticated `gh`. Both are the USER'S OWN TOOLS, and
  // each NEED carries the command that fixes it. There is no credential store to probe: gov-work stores
  // no secrets and needs no identity provider (ADR: three clients). Silent no-op on a healthy machine;
  // $GOV_SKIP_PREFLIGHT bypasses it for non-interactive automation.
  if (!("GOV_SKIP_PREFLIGHT" in process.env)) {
    const pf = preflight(assembleNeeds(), {
      gitConfig: (k) => tryRun("git", ["-C", home, "config", "--get", k]) || undefined,
      ghAuthOk: () => okProcess("gh", [...GH_SIGNED_IN_ARGS], { pgm: "gov-work:cli:main" }),
    });
    if (!pf.ok) {
      for (const line of renderGap(pf.gap)) process.stderr.write(`${line}\n`);
      return 3;
    }
  }

  const print = (result: CommandResult): number => {
    for (const line of result.lines) process.stdout.write(`${line}\n`);
    return result.code;
  };
  const result = route(parsed, ctx);
  // A command whose writes go through a port finishes asynchronously (`gov issue`); bin.ts awaits it.
  if (result.perform) {
    const rest = result.perform;
    return rest().then(print, (e: unknown) => print({ code: 1, lines: [`gov ${parsed.command}: ${(e as Error)?.message ?? String(e)}`] }));
  }
  const code = print(result);
  // `gov merge` landed a task: a project started from issues is offered its close when its work is done
  // (gadf#479 slice 4). The router may not ask; this layer may. The merge's own exit code stands unless close ran.
  if (result.followUp?.kind === "offer-close" && code === 0) {
    const board = { owner: config.githubOrg, number: result.followUp.boardNumber };
    return offerClose({
      tracker: pickAdapter(builtInProviders, "workTracker", config.adapters.workTracker),
      anchor: () => ctx.anchor.find({ owner: board.owner, ownerField: "organization", number: board.number }, config.workspaceRepo),
      interactive: process.stdin.isTTY === true,
      prompt: askLineOrNull,
      print: (l) => process.stdout.write(`${l}\n`),
      runClose: async () => main(["close"], now),
    }, board).then((closed) => closed ?? code, () => code);
  }
  return code;
}

/** `gov self-update` — plan, show, ask, install with the npm beside this gov's own Node, then say what comes next. */
function selfUpdateCommand(positionals: readonly string[], flags: Readonly<Record<string, string | boolean>>): number {
  const current = readCliVersion();
  const registry = flagStr(flags as Record<string, string | boolean>, "registry") ?? process.env.GOV_REGISTRY ?? undefined;
  const npm = npmBeside(process.execPath, process.platform);
  const tag = "next" in flags ? "next" : "latest" in flags ? "latest" : null;
  const version = positionals[0] ?? null;
  let distTags: Record<string, string> | null = null;
  if (version === null) {
    const r = runResult(npm, ["view", PACKAGE_NAME, "dist-tags", "--json", ...(registry ? [PACKAGE_NAME.startsWith("@") ? `--${PACKAGE_NAME.split("/")[0]}:registry=${registry}` : `--registry=${registry}`] : [])], { pgm: "gov-work:cli:self-update", fn: "distTags" });
    try { distTags = r.status === 0 ? (JSON.parse(r.stdout) as Record<string, string>) : null; } catch { distTags = null; }
  }
  const packageRoot = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
  const plan = selfUpdatePlan({
    target: resolveTarget({ current, version, tag, distTags }), current,
    kind: installKindOf(packageRoot, process.platform, process.env), npm, ...(registry ? { registry } : {}),
  });
  const dryRun = "dry-run" in flags;
  for (const line of formatSelfUpdatePlan(plan, dryRun)) process.stdout.write(`${line}\n`);
  if (plan.kind === "error") return 1;
  if (plan.kind !== "install" || dryRun) return 0;
  if (!("yes" in flags)) {
    if (!process.stdin.isTTY) { process.stderr.write("gov self-update: nothing installed — no terminal to ask in. Add --yes to install.\n"); return 1; }
    const answer = readlineSyncQuestion("Install it now? [y/N] ");
    if (!/^y(es)?$/i.test(answer.trim())) { process.stdout.write("Nothing was installed.\n"); return 0; }
  }
  const code = runInteractive(plan.npm, plan.args, { pgm: "gov-work:cli:self-update", fn: "install", spawn: { shell: process.platform === "win32" } });
  if (code !== 0) { process.stderr.write(`gov self-update: npm could not install ${PACKAGE_NAME}@${plan.to} (exit ${code}) — the output above says why. This gov (${current}) is unchanged.\n`); return 1; }
  process.stdout.write(`gov ${plan.to} is installed. (A window opened before this still runs ${current} until you open a new one.)\n`);
  for (const line of AFTER_UPDATE) process.stdout.write(`${line}\n`);
  return 0;
}

/**
 * One line from the terminal, or null when none was read — end of input, or the terminal closed. For a question
 * whose empty answer means YES (`[Y/n]`), where `readlineSyncQuestion`'s "" on a failed read would be taken as
 * consent (gadf#479 live run, 2026-12-28).
 */
function askLineOrNull(q: string): Promise<string | null> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY === true });
    let answered = false;
    rl.on("close", () => { if (!answered) resolve(null); });
    rl.question(q, (line) => { answered = true; rl.close(); resolve(line); });
  });
}

/** One line from the terminal, synchronously (the command flow here is synchronous). */
function readlineSyncQuestion(q: string): string {
  process.stdout.write(q);
  const buf = Buffer.alloc(256);
  let out = "";
  for (;;) {
    let n: number;
    try { n = fsSync.readSync(0, buf, 0, buf.length, null); } catch { break; }
    if (n <= 0) break;
    out += buf.toString("utf8", 0, n);
    if (out.includes("\n")) break;
  }
  return out.split("\n")[0] ?? "";
}
