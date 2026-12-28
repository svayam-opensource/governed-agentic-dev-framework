// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import { expect } from "chai";
import { mainActions, visibleActions, formatMainMenu, formatMenuHeader, formatActionList, formatLevel, resolveTopChoice, contextEnvs, pickPreference, prefChoices, BYE, type MenuContext } from "../../src/cli/menu.js";
import { specFor } from "../../src/preferences.js";

const CTX: MenuContext = { orgName: "Acme Inc", githubOrg: "Acme", branch: "main", user: "rk", workspaceCount: 2, cliVersion: "1.0.0" };

const labels = (ctx: MenuContext): string[] => visibleActions(ctx).map((a) => a.label);
const adminCmds = (ctx: MenuContext): string[] => {
  const a = visibleActions(ctx).find((x) => x.label === "Admin");
  return a && a.kind === "submenu" ? a.commands.map((c) => c.cmd) : [];
};

describe("gov-work — interactive menu (context-scoped)", () => {
  // The menu used to MERGE verbs discovered from the gov-cicd and do-admin plugins. The three clients each
  // render their own menu now (adr-three-clients, PRJ-43), so gov's menu offers gov's verbs and nothing else.
  it("offers only gov-work's own submenus — no discovered plugin verbs", () => {
    const keys = mainActions().map((a) => a.key);
    expect(keys, "Help left the menu (2026-09-22) — the CLI documents itself").to.deep.equal(["work", "admin"]);
    expect(mainActions().find((x) => x.label === "Operate"), "Operate was the gov-cicd merge").to.equal(undefined);
    expect(mainActions().find((x) => x.label === "Infra"), "Infra was the do-admin merge").to.equal(undefined);
  });

  // The menu is the HUMAN surface. Status (list/list-all/status) left on 2026-08-07 — those are the
  // work-management system's answers — and Admin now carries only what an agent cannot do for you.
  it("GOVERNED context: Work · Admin, and Admin is org + doctor + preferences + project + issue + upgrade", () => {
    const g = { ...CTX, mode: "governed" as const };
    expect(labels(g)).to.deep.equal(["Work", "Admin"]);
    // `project` (#182, plan 03 L06): starting a project is a person's decision — what an agent cannot do for you.
    // `issue` beside it (D16, Policy Owner 2026-10-13).
    expect(adminCmds(g)).to.deep.equal(["org", "doctor", "preferences", "project", "issue", "upgrade"]);
  });

  it("`issue` asks for its title (required), then the board and intent (optional) — the flags `gov issue` takes (D16)", () => {
    const a = visibleActions({ ...CTX, mode: "project" as const, project: "PRJ-43" }).find((x) => x.label === "Admin");
    const issue = a && a.kind === "submenu" ? a.commands.find((c) => c.cmd === "issue") : undefined;
    expect(issue, "issue is in Admin").to.not.equal(undefined);
    expect(issue!.argHint).to.equal(undefined);
    expect(issue!.flagArgs?.map((f) => [f.name, !!f.optional])).to.deep.equal([["title", false], ["board", true], ["intent", true]]);
  });

  it("PROJECT context: upgrade and project are governed-only, the rest (issue included) travels", () => {
    const p = { ...CTX, mode: "project" as const, project: "PRJ-43" };
    expect(adminCmds(p), "upgrade is governed-only; the rest travels").to.deep.equal(["org", "doctor", "preferences", "issue"]);
    expect(visibleActions(p).find((a) => a.label === "Status"), "Status is the work-mgmt system's").to.equal(undefined);
  });


  // Was a regression guard (2026-07-17) for `manage` being missing from GOVERNED Admin. `manage` is no
  // longer a menu item at all — assignment is the work-management system's answer, asked through the
  // work-mgmt port or its own UI — so the guard now asserts the verb still RUNS, not that it is offered.
  it("`manage` is no longer a menu item — it is the work-mgmt system's answer", () => {
    for (const mode of ["governed", "project"] as const) {
      expect(adminCmds({ ...CTX, mode, ...(mode === "project" ? { project: "PRJ-43" } : {}) }), mode).to.not.include("manage");
    }
  });


  // PRJ-121, 2026-09-22: Admin vanished in NONE — and with it `org use`, the only way OUT of NONE.
  it("NONE context: Admin stays, with org + doctor — the way out of NONE is a menu item", () => {
    expect(labels({ ...CTX, mode: "none" })).to.deep.equal(["Work", "Admin"]);
    expect(adminCmds({ ...CTX, mode: "none" })).to.deep.equal(["org", "doctor", "preferences"]);
  });

  it("NONE with orgs registered: Work says choose an org, not set one up", () => {
    const m = formatActionList({ ...CTX, mode: "none", workspaceCount: 2 }).join("\n");
    expect(m).to.match(/Work.*choose a working org first/).and.not.match(/gov setup/);
    expect(formatActionList({ ...CTX, mode: "none", workspaceCount: 0 }).join("\n")).to.match(/set up a workspace first.*gov setup/);
  });

  it("the header and the action list are separate — the loop prints the header once", () => {
    const header = formatMenuHeader(CTX).join("\n");
    const list = formatActionList(CTX).join("\n");
    expect(header).to.contain("(gov 1.0.0)").and.not.contain("o) switch org");
    expect(list).to.contain("o) switch org").and.not.contain("(gov ");
    expect(formatMainMenu(CTX)).to.deep.equal([...formatMenuHeader(CTX), ...formatActionList(CTX)]);
  });

  it("no org name → the framework's name once, not doubled", () => {
    const h = formatMenuHeader({ cliVersion: "1.0.0" }).join("\n");
    expect(h).to.contain("Governed Agentic Development Framework (gov 1.0.0)");
    expect(h).to.not.contain("Framework — Governed");
  });

  it("the footer points at the command line's help", () => {
    expect(formatActionList(CTX).join("\n")).to.contain("Command line: `gov help` · `gov <command> --help`");
  });

  it("contextEnvs: PROJECT = local only; GOVERNED/other = dev/uat/prod", () => {
    expect(contextEnvs("project")).to.deep.equal(["local"]);
    expect(contextEnvs("governed")).to.deep.equal(["dev", "uat", "prod"]);
  });

  it("numbering matches between render and resolveTopChoice under the SAME context", () => {
    const g = { ...CTX, mode: "governed" as const };
    const rendered = visibleActions(g).map((a) => a.label);
    rendered.forEach((label, i) => {
      const r = resolveTopChoice(String(i + 1), g);
      expect(r.kind === "action" && r.action.label).to.equal(label);
    });
  });

  it("renders the banner + context line; Work adapts per mode", () => {
    const m = formatMainMenu(CTX).join("\n");
    expect(m).to.match(/Acme Inc — Governed Agentic Development Framework \(gov 1\.0\.0\)/);
    const p = formatMainMenu({ ...CTX, mode: "project", project: "PRJ-43" }).join("\n");
    expect(p).to.match(/Context: PROJECT \(PRJ-43\)/);
    expect(p).to.match(/Work.*continue the current project \(PRJ-43\), or start from issues/);
    expect(formatMainMenu({ ...CTX, mode: "governed" }).join("\n")).to.match(/Context: GOVERNED/);
  });

  it("resolves o / quit / unknown", () => {
    expect(resolveTopChoice("o", CTX)).to.deep.equal({ kind: "org" });
    expect(resolveTopChoice("c", CTX), "c shows the context header again").to.deep.equal({ kind: "context" });
    expect(resolveTopChoice("0", CTX)).to.deep.equal({ kind: "quit" });
    expect(resolveTopChoice("99", CTX)).to.deep.equal({ kind: "unknown" });
  });
});


// Policy Owner, 2026-09-22 — one place for a person's settings, reachable from the menu as well as the CLI.
describe("the menu offers a person their own settings", () => {
  it("Admin → preferences, with list / set / reset / path under it", () => {
    const a = visibleActions({ ...CTX, mode: "governed" }).find((x) => x.label === "Admin");
    const prefs = a && a.kind === "submenu" ? a.commands.find((c) => c.cmd === "preferences") : undefined;
    expect(prefs, "preferences is an Admin command").to.not.equal(undefined);
    expect(prefs!.subs?.map((s) => s.cmd)).to.deep.equal(["list", "set", "reset", "path"]);
  });

  it("display.menuHeader: 'always' redraws the header on every return", () => {
    // The default ("once") is the menu redesign of 361fe04; this is the person's way to have the old behaviour.
    expect(formatMainMenu({ ...CTX, headerEvery: true })).to.deep.equal([...formatMenuHeader(CTX), ...formatActionList(CTX)]);
  });
});


// PRJ-121 F240 (Policy Owner, 2026-12-11): people install once and use the client every day — the installer's colours,
// a breadcrumb at every level, the same list shape at the top as below it, and settings asked rather than typed.
describe("F240 — the gov client's menu", () => {
  // eslint-disable-next-line no-control-regex
  const strip = (t: string): string => t.replace(/\u001b\[[0-9;]*m/g, "");

  it("the main menu is a numbered list like every level, not a table", () => {
    const list = formatActionList({ ...CTX, mode: "governed" });
    expect(list).to.include("     1) Work     start or continue a project, or start from issues");
    expect(list).to.include("     2) Admin    this machine and this org");
    expect(list.join("\n")).to.not.contain("Goes to").and.not.contain("----");
  });

  it("each level is headed by where you are — Admin › preferences — in orange, and ends with 0) back", () => {
    const a = visibleActions({ ...CTX, mode: "governed" }).find((x) => x.label === "Admin");
    const prefs = a && a.kind === "submenu" ? a.commands.find((c) => c.cmd === "preferences") : undefined;
    const lines = formatLevel(["Admin", "preferences"], prefs!.subs!, true);
    expect(lines[1]).to.equal("\u001b[1;38;5;208mAdmin › preferences\u001b[0m");
    expect(lines.map(strip)).to.include("     1) list   every setting, its value, and whether it is yours");
    expect(lines[lines.length - 1]).to.equal("     0) back");
  });

  it("the header's title is orange and nothing else in it is coloured but the version (dim)", () => {
    const h = formatMenuHeader({ ...CTX, mode: "governed" }, true);
    // eslint-disable-next-line no-control-regex
    expect(h[1]).to.match(/^\u001b\[1;38;5;208mAcme Inc — Governed/);
    expect(h[2], "one line: org · user · context").to.equal("  Org: Acme  ·  User: rk  ·  Context: GOVERNED (org home)");
  });

  it("a setting is chosen by number or name, and its value question offers what it accepts", () => {
    expect(pickPreference("display.color")?.key).to.equal("display.color");
    expect(pickPreference("1")?.key).to.equal("work.agent.ask");
    expect(pickPreference("nope")).to.equal(null);
    expect(prefChoices(specFor("display.color")!)).to.equal("[auto | always | never]");
    expect(prefChoices(specFor("work.picker.localFirst")!)).to.equal("[true | false]");
    expect(prefChoices(specFor("work.picker.pageSize")!)).to.equal("[5–50]");
  });

  it("set and reset ask for the setting; set also asks for the value", () => {
    const a = visibleActions({ ...CTX, mode: "governed" }).find((x) => x.label === "Admin");
    const subs = a && a.kind === "submenu" ? a.commands.find((c) => c.cmd === "preferences")!.subs! : [];
    const set = subs.find((c) => c.cmd === "set")!; const reset = subs.find((c) => c.cmd === "reset")!;
    expect([set.subjectKind, set.asksValue, set.argHint]).to.deep.equal(["preference", true, undefined]);
    expect([reset.subjectKind, reset.asksValue]).to.deep.equal(["preference", undefined]);
  });

  it("only a command that changes the active org ends the menu", () => {
    const a = visibleActions({ ...CTX, mode: "governed" }).find((x) => x.label === "Admin");
    const cmds = a && a.kind === "submenu" ? a.commands : [];
    const ending = cmds.flatMap((c) => [c, ...(c.subs ?? [])].filter((x) => x.endsMenu).map((x) => x.cmd));
    expect(ending).to.deep.equal(["use", "remove"]);
  });

  it("leaving says how to come back, with gov in cyan", () => {
    expect(BYE(true).join("\n")).to.contain("Bye. Start again any time with:  \u001b[1;36mgov\u001b[0m");
    expect(BYE().join("\n")).to.contain("Start again any time with:  gov");
  });
});
