// The two views in PatchLens's own place in the activity bar:
//   Lenses   — every lens found, by task; click to open its tab.
//   Settings — where lenses are looked for, auto-open, the schema.

import * as path from "node:path";
import * as vscode from "vscode";
import { analysisRoots, findLenses, type LensFile } from "./discover";
import { LANGS, readLang } from "./lang";

type LensNode =
  | { type: "task"; taskDir: string; root: string; files: LensFile[] }
  | { type: "file"; file: LensFile };

export class LensesView implements vscode.TreeDataProvider<LensNode> {
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private files: LensFile[] = [];

  async refresh(): Promise<LensFile[]> {
    this.files = await findLenses();
    this.changed.fire();
    return this.files;
  }

  get all(): LensFile[] {
    return this.files;
  }

  getChildren(node?: LensNode): LensNode[] {
    if (!node) {
      const tasks = new Map<string, LensNode & { type: "task" }>();
      for (const f of this.files) {
        const key = `${f.root}\0${f.taskDir}`;
        if (!tasks.has(key)) tasks.set(key, { type: "task", taskDir: f.taskDir, root: f.root, files: [] });
        tasks.get(key)!.files.push(f);
      }
      return [...tasks.values()];
    }
    return node.type === "task" && node.files.length > 1 ? node.files.map((file) => ({ type: "file" as const, file })) : [];
  }

  getTreeItem(node: LensNode): vscode.TreeItem {
    if (node.type === "task") {
      const main = node.files.find((f) => f.kind === "analysis") ?? node.files[0];
      const item = new vscode.TreeItem(node.taskDir,
        node.files.length > 1 ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
      item.description = main.broken ? "cannot be read" : main.title;
      // The title and the error are text written by an agent: appended as
      // plain text, so markdown in them (a remote image) is never rendered on
      // hover (third audit, S3).
      const tip = new vscode.MarkdownString();
      tip.appendText(main.title);
      if (main.broken) tip.appendText(`\n\n⚠ ${main.broken}`);
      tip.appendText("\n\n");
      tip.appendCodeblock(path.join(node.root, node.taskDir), "text");
      item.tooltip = tip;
      item.iconPath = new vscode.ThemeIcon(main.broken ? "warning" : "telescope");
      item.contextValue = "lens";
      item.command = { command: "patchlens.openLens", title: "Open", arguments: [main.uri] };
      (item as { lensUri?: vscode.Uri }).lensUri = main.uri;
      return item;
    }
    const f = node.file;
    const item = new vscode.TreeItem(f.kind);
    item.description = f.broken ? "cannot be read" : f.title;
    item.iconPath = new vscode.ThemeIcon(f.broken ? "warning" : f.kind === "analysis" ? "telescope" : "git-commit");
    item.contextValue = "lens";
    item.command = { command: "patchlens.openLens", title: "Open", arguments: [f.uri] };
    (item as { lensUri?: vscode.Uri }).lensUri = f.uri;
    return item;
  }
}

type SettingNode =
  | { type: "roots" }
  | { type: "root"; path: string }
  | { type: "addRoot" }
  | { type: "autoOpen" }
  | { type: "lang" }
  | { type: "schema" }
  | { type: "all" };

export class SettingsView implements vscode.TreeDataProvider<SettingNode> {
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private roots: string[] = [];
  private lang = "";

  async refresh(): Promise<void> {
    this.roots = await analysisRoots();
    this.lang = await readLang();
    this.changed.fire();
  }

  getChildren(node?: SettingNode): SettingNode[] {
    if (!node) return [{ type: "roots" }, { type: "autoOpen" }, { type: "lang" }, { type: "schema" }, { type: "all" }];
    if (node.type === "roots") return [...this.roots.map((p) => ({ type: "root" as const, path: p })), { type: "addRoot" }];
    return [];
  }

  getTreeItem(node: SettingNode): vscode.TreeItem {
    const cfg = vscode.workspace.getConfiguration("patchlens");
    switch (node.type) {
      case "roots": {
        const i = new vscode.TreeItem("Where lenses are found", vscode.TreeItemCollapsibleState.Expanded);
        i.iconPath = new vscode.ThemeIcon("folder-library");
        i.tooltip = "Each workspace folder and its parent are looked at for .analysis/; add more below.";
        return i;
      }
      case "root": {
        const i = new vscode.TreeItem(tildify(node.path));
        i.iconPath = new vscode.ThemeIcon("folder");
        i.command = { command: "revealFileInOS", title: "Reveal", arguments: [vscode.Uri.file(node.path)] };
        i.tooltip = node.path;
        return i;
      }
      case "addRoot": {
        const i = new vscode.TreeItem("Add a folder…");
        i.iconPath = new vscode.ThemeIcon("add");
        i.command = { command: "patchlens.addRoot", title: "Add a folder" };
        return i;
      }
      case "autoOpen": {
        const on = cfg.get<boolean>("autoOpen", true);
        const i = new vscode.TreeItem(`Open a new lens by itself: ${on ? "on" : "off"}`);
        i.iconPath = new vscode.ThemeIcon(on ? "check" : "circle-large-outline");
        i.command = { command: "patchlens.toggleAutoOpen", title: "Toggle" };
        i.tooltip = "When an agent writes a new lens, open its tab right away.";
        return i;
      }
      case "lang": {
        const name = LANGS.find((l) => l.code === this.lang)?.name ?? this.lang;
        const i = new vscode.TreeItem(`Lens language: ${this.lang ? name : "English"}`);
        i.iconPath = new vscode.ThemeIcon("globe");
        i.command = { command: "patchlens.chooseLang", title: "Choose the lens language" };
        i.tooltip = "The language agents write a new lens's explanations in. Paths, names, code and technical terms stay English. Stored in git config --global patchlens.lang.";
        return i;
      }
      case "schema": {
        const i = new vscode.TreeItem("Lens format (JSON schema)");
        i.iconPath = new vscode.ThemeIcon("json");
        i.command = { command: "patchlens.openSchema", title: "Open schema" };
        return i;
      }
      case "all": {
        const i = new vscode.TreeItem("All settings…");
        i.iconPath = new vscode.ThemeIcon("settings-gear");
        i.command = { command: "patchlens.openSettings", title: "Settings" };
        return i;
      }
    }
  }
}

function tildify(p: string): string {
  const home = process.env.HOME;
  return home && p.startsWith(home) ? "~" + p.slice(home.length) : p;
}
