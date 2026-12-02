// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Governed — the VS Code-family shell over `gov ide` (PRJ-121 F197).
 *
 * This file is wiring: commands, dialogs, terminals, opening a folder. What to show and what may happen comes
 * from gov, through src/core. It never reads, stores or asks for a credential: every sign-in is a command
 * typed into a terminal the person watches.
 */
import * as vscode from "vscode";
import { matchPending, planLaunch, type LaunchPlan, type PendingLaunch } from "./core/agent-launch";
import { mismatchMessage, type AgentRow } from "./core/contract";
import { openProject, type Failure, type FlowResult, type FlowUi } from "./core/flows";
import { GovClient } from "./core/gov-client";
import { installCommand, UPGRADE_GOV_COMMAND } from "./core/install";
import { nodeRunner } from "./core/runner";
import { presetWindow, readWindowPick, WINDOW_BUTTONS, type WindowChoice } from "./core/window";
import { ProjectsView, StatusView, type Node } from "./vscode/views";

const PENDING_KEY = "governed.pendingLaunch";

export type { WindowChoice };

export interface HostUi extends FlowUi {
  chooseWindow(projectDir: string): Promise<WindowChoice | undefined>;
}

/** What `activate` returns. The integration test drives the extension through it; nothing else should. */
export interface GovernedApi {
  readonly status: StatusView;
  readonly projects: ProjectsView;
  /** Replace dialogs (a test cannot click a modal). */
  setUi(ui: Partial<HostUi>): void;
  open(projectId: string): Promise<FlowResult>;
  launchAgent(p: PendingLaunch): Promise<LaunchPlan>;
}

function terminal(name: string, command: string, cwd?: string): vscode.Terminal {
  const t = vscode.window.createTerminal({ name: `Governed: ${name}`, ...(cwd ? { cwd } : {}) });
  t.show();
  t.sendText(command);
  return t;
}

const defaultUi: HostUi = {
  async confirmStart(_id, title, detail, confirmLabel) {
    const pick = await vscode.window.showWarningMessage(title, { modal: true, detail }, confirmLabel);
    return pick === confirmLabel;
  },
  async pickAgent(agents: readonly AgentRow[], defaultId) {
    const items = agents.map((a) => ({
      label: a.tool,
      description: [a.id, a.default || a.id === defaultId ? "default" : null].filter(Boolean).join(" · "),
      id: a.id,
    }));
    const pick = await vscode.window.showQuickPick(items, { title: "Which agent should open this project?", ignoreFocusOut: true });
    return pick?.id;
  },
  progress(title, work) {
    return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, work));
  },
  async chooseWindow(projectDir) {
    // F197 ruling: an empty window is reused; otherwise `governed.openIn` decides, or the person is asked once.
    const config = vscode.workspace.getConfiguration("governed");
    const preset = presetWindow(config.get<string>("openIn", "ask"), (vscode.workspace.workspaceFolders ?? []).length > 0);
    if (preset) return preset;
    const pick = readWindowPick(
      await vscode.window.showInformationMessage(
        `Open ${projectDir}?`,
        { modal: true, detail: "An “Always” answer is kept in the setting Governed › Open In; change it there." },
        ...WINDOW_BUTTONS,
      ),
    );
    if (pick?.remember) await config.update("openIn", pick.remember, vscode.ConfigurationTarget.Global);
    return pick?.where;
  },
};

export function activate(context: vscode.ExtensionContext): GovernedApi {
  const output = vscode.window.createOutputChannel("Governed");
  context.subscriptions.push(output);
  const client = (): GovClient =>
    new GovClient(nodeRunner(), {
      gov: vscode.workspace.getConfiguration("governed").get<string>("govPath", ""),
      onStderr: (c) => output.append(c),
    });
  let ui: HostUi = defaultUi;

  const status = new StatusView(client, process.platform);
  const projects = new ProjectsView(client, process.platform);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("governed.status", status),
    vscode.window.registerTreeDataProvider("governed.projects", projects),
  );

  async function reportFailure(o: Failure): Promise<void> {
    if (o.kind === "gov-missing") {
      const INSTALL = "Install gov";
      const SET = "Set gov path";
      const pick = await vscode.window.showErrorMessage("gov is not installed, or not on your PATH.", INSTALL, SET);
      if (pick === INSTALL) terminal("install gov", installCommand(process.platform));
      if (pick === SET) await vscode.commands.executeCommand("workbench.action.openSettings", "governed.govPath");
      return;
    }
    if (o.kind === "contract-mismatch") {
      const UPGRADE = "Upgrade gov";
      const pick = await vscode.window.showErrorMessage(mismatchMessage(o), ...(o.upgrade === "gov" ? [UPGRADE] : []));
      if (pick === UPGRADE) terminal("upgrade gov", UPGRADE_GOV_COMMAND);
      return;
    }
    if (o.error.code === "no-org") {
      const RUN = "Run gov in a terminal";
      const pick = await vscode.window.showErrorMessage(
        "No organization is set up on this machine yet. Adopting or joining one asks questions only you can answer, so run gov once in a terminal.",
        RUN,
      );
      if (pick === RUN) terminal("set up", o.error.fix ?? "gov");
      return;
    }
    const fix = o.error.fix;
    const RUN = fix ? `Run \`${fix}\`` : undefined;
    const pick = await vscode.window.showErrorMessage(o.error.message, ...(RUN ? [RUN] : []));
    if (RUN && pick === RUN && fix) terminal(o.error.code, fix);
  }

  async function launchAgent(p: PendingLaunch): Promise<LaunchPlan> {
    const plan = planLaunch({
      project: p.project,
      projectDir: p.projectDir,
      kickoffPrompt: p.kickoffPrompt,
      agentId: p.agentId,
      ...(p.agentTool ? { agentTool: p.agentTool } : {}),
      installedExtensions: new Set(vscode.extensions.all.map((e) => e.id.toLowerCase())),
      availableCommands: new Set(await vscode.commands.getCommands(true)),
      uriScheme: vscode.env.uriScheme,
    });
    output.appendLine(`[governed] ${p.project}: ${plan.kind === "terminal" ? `terminal (${plan.reason}): ${plan.command}` : `opening ${plan.label}`}`);
    const fallback = (why: string): LaunchPlan => {
      // With no extensions and no commands, the plan is always the terminal.
      const t = planLaunch({ ...p, installedExtensions: new Set(), availableCommands: new Set(), uriScheme: vscode.env.uriScheme });
      if (t.kind === "terminal") terminal(p.project, t.command, t.cwd);
      output.appendLine(`[governed] ${why}; fell back to: ${t.kind === "terminal" ? t.command : t.kind}`);
      return t;
    };
    try {
      if (plan.kind === "terminal") {
        terminal(p.project, plan.command, plan.cwd);
        return plan;
      }
      // The panel gets the prompt; the clipboard keeps a copy in case a panel opens without it.
      await vscode.env.clipboard.writeText(p.kickoffPrompt);
      if (plan.kind === "command") await vscode.commands.executeCommand(plan.command, ...plan.args);
      else if (!(await vscode.env.openExternal(vscode.Uri.parse(plan.uri, true)))) return fallback(`${plan.label} did not open`);
      void vscode.window.showInformationMessage(`Opened ${plan.label} with the session-start prompt (also on your clipboard).`);
      return plan;
    } catch (e) {
      return fallback(`${plan.kind === "terminal" ? "terminal" : plan.label} failed: ${(e as Error)?.message ?? String(e)}`);
    }
  }

  async function open(projectId: string): Promise<FlowResult> {
    const r = await openProject(client(), ui, projectId);
    if (r.kind === "failed") {
      void reportFailure(r.outcome);
      return r;
    }
    if (r.kind === "declined") {
      void vscode.window.showInformationMessage(`${projectId}: left alone. Nothing was started.`);
      return r;
    }
    projects.refresh();
    status.refresh();
    const a = r.answer;
    const pending: PendingLaunch = {
      project: a.project,
      projectDir: a.projectDir,
      kickoffPrompt: a.kickoffPrompt,
      agentId: a.agent?.id ?? null,
      ...(a.agent ? { agentTool: a.agent.tool } : {}),
      createdAt: Date.now(),
    };
    const here = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    if (matchPending(pending, here, Date.now())) {
      await launchAgent(pending);
      return r;
    }
    const where = await ui.chooseWindow(a.projectDir);
    if (!where) return r;
    // Opening a folder restarts this extension; the instance in the project's window finishes the launch.
    await context.globalState.update(PENDING_KEY, pending);
    await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(a.projectDir), { forceNewWindow: where === "new" });
    return r;
  }

  const projectIdOf = (arg: Node | string | undefined): string | undefined =>
    typeof arg === "string" ? arg : arg?.type === "project" ? arg.view.id : undefined;

  context.subscriptions.push(
    vscode.commands.registerCommand("governed.refresh", () => { status.refresh(); projects.refresh(); }),
    vscode.commands.registerCommand("governed.checkAccess", () => projects.refreshWith(true)),
    vscode.commands.registerCommand("governed.join", (arg?: Node | string) => { const id = projectIdOf(arg); return id ? open(id) : undefined; }),
    vscode.commands.registerCommand("governed.start", (arg?: Node | string) => { const id = projectIdOf(arg); return id ? open(id) : undefined; }),
    vscode.commands.registerCommand("governed.runInTerminal", (arg?: Node | string) => {
      const cmd = typeof arg === "string" ? arg : arg?.type === "row" ? arg.row.command : undefined;
      if (cmd) terminal(cmd.split(" ").slice(0, 2).join(" "), cmd);
    }),
    vscode.commands.registerCommand("governed.installGov", () => terminal("install gov", installCommand(process.platform))),
    vscode.commands.registerCommand("governed.signInAgent", async () => {
      const o = await client().agents();
      if (o.kind !== "ok") return reportFailure(o);
      const items = o.value.agents.flatMap((a) =>
        a.variants.filter((v) => v.login).map((v) => ({ label: a.tool, description: v.login!, login: v.login! })));
      if (items.length === 0) {
        void vscode.window.showInformationMessage("None of your organization's agents signs in from a terminal. Sign in inside the agent's own panel.");
        return;
      }
      const pick = await vscode.window.showQuickPick(items, { title: "Sign in to which agent? (runs in a terminal)" });
      if (pick) terminal(`sign in ${pick.label}`, pick.login);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("governed.govPath")) { status.refresh(); projects.refresh(); }
    }),
  );

  // The other half of the hand-off in `open`: this window was opened on a project folder gov just set up.
  const pending = context.globalState.get<PendingLaunch>(PENDING_KEY);
  if (pending) {
    const here = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const now = Date.now();
    const match = matchPending(pending, here, now);
    // Taken once by the window it was meant for; dropped once stale. Another window leaves it alone.
    const stale = !matchPending(pending, [pending.projectDir], now);
    if (match || stale) void context.globalState.update(PENDING_KEY, undefined);
    if (match) void launchAgent(match);
  }

  return {
    status,
    projects,
    setUi: (u) => { ui = { ...ui, ...u }; },
    open,
    launchAgent,
  };
}

export function deactivate(): void {
  /* nothing held open */
}
