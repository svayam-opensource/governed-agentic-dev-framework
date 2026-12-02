// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The Governed sidebar: the Status view and the Projects tree. Both only render what view-model.ts made of
 * gov's answers.
 */
import * as vscode from "vscode";
import type { GovClient } from "../core/gov-client";
import { problemRows, projectViews, statusRows, type ProjectView, type RowIcon, type StatusRow } from "../core/view-model";

export type Node =
  | { readonly type: "row"; readonly row: StatusRow }
  | { readonly type: "project"; readonly view: ProjectView };

const ICONS: Record<RowIcon, vscode.ThemeIcon> = {
  ok: new vscode.ThemeIcon("pass", new vscode.ThemeColor("testing.iconPassed")),
  warn: new vscode.ThemeIcon("warning", new vscode.ThemeColor("problemsWarningIcon.foreground")),
  error: new vscode.ThemeIcon("error", new vscode.ThemeColor("problemsErrorIcon.foreground")),
  info: new vscode.ThemeIcon("info"),
  person: new vscode.ThemeIcon("account"),
  org: new vscode.ThemeIcon("organization"),
  version: new vscode.ThemeIcon("versions"),
};

function rowItem(row: StatusRow): vscode.TreeItem {
  const item = new vscode.TreeItem(row.label, vscode.TreeItemCollapsibleState.None);
  item.description = row.description;
  item.tooltip = row.tooltip;
  item.iconPath = ICONS[row.icon];
  if (row.command) {
    item.contextValue = "governed.step";
    item.command = { command: "governed.runInTerminal", title: "Run in terminal", arguments: [row.command] };
  }
  return item;
}

abstract class GovView implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private cache: Promise<Node[]> | null = null;

  constructor(protected readonly client: () => GovClient, protected readonly platform: NodeJS.Platform) {}

  protected abstract load(): Promise<Node[]>;

  /** The current rows, loading them once. Exposed so the integration test can read what the view shows. */
  nodes(): Promise<Node[]> {
    if (!this.cache) this.cache = this.load();
    return this.cache;
  }

  refresh(): void {
    this.cache = null;
    this.changed.fire(undefined);
  }

  getChildren(element?: Node): Promise<Node[]> | Node[] {
    return element ? [] : this.nodes();
  }

  getTreeItem(n: Node): vscode.TreeItem {
    if (n.type === "row") return rowItem(n.row);
    const v = n.view;
    const item = new vscode.TreeItem(v.label, vscode.TreeItemCollapsibleState.None);
    item.id = v.id;
    item.description = v.description;
    item.tooltip = v.tooltip;
    item.contextValue = v.contextValue;
    item.iconPath = new vscode.ThemeIcon(v.row.started ? (v.row.cloned ? "folder-active" : "folder") : "circle-outline");
    return item;
  }
}

export class StatusView extends GovView {
  protected async load(): Promise<Node[]> {
    return statusRows(await this.client().status(), this.platform).map((row) => ({ type: "row" as const, row }));
  }
}

export class ProjectsView extends GovView {
  private checkAccess = false;

  refreshWith(checkAccess: boolean): void {
    this.checkAccess = checkAccess;
    this.refresh();
  }

  protected async load(): Promise<Node[]> {
    const o = await this.client().projects(this.checkAccess);
    if (o.kind !== "ok") return problemRows(o, this.platform).map((row) => ({ type: "row" as const, row }));
    const views = projectViews(o.value);
    if (views.length === 0) return [{ type: "row", row: { label: "No open projects", description: `on ${o.value.org}'s boards`, icon: "info" } }];
    return views.map((view) => ({ type: "project" as const, view }));
  }
}
