// PatchLens: an agent's analysis of one task, as tiles in an editor tab.
//
// Lenses are files (.analysis/<TASK>/lens/*.json beside the repositories); this
// extension finds them, lists them in its own activity-bar place, opens each
// in a tab, and redraws a tab when its file changes. Nothing has to be running
// for an agent to write a lens: the file is the interface.

import * as path from "node:path";
import * as vscode from "vscode";
import { analysisRoots, expandHome, type LensFile } from "./discover";
import { LensPanel } from "./panel";
import { forgetDbtIndex } from "./resolve/locate";
import { LensesView, SettingsView } from "./views";
import { BUILD } from "./build";
import { readFileSync } from "node:fs";

export async function activate(ctx: vscode.ExtensionContext): Promise<void> {
  const lenses = new LensesView();
  const settings = new SettingsView();
  ctx.subscriptions.push(
    vscode.window.registerTreeDataProvider("patchlens.lenses", lenses),
    vscode.window.registerTreeDataProvider("patchlens.settings", settings),
  );

  const baseOf = (uri: vscode.Uri): string =>
    lenses.all.find((f) => f.uri.fsPath === uri.fsPath)?.base
    // .../<base>/.analysis/<task>/lens/<file>.json
    ?? path.resolve(path.dirname(uri.fsPath), "..", "..", "..");

  const open = (uri: vscode.Uri, preserveFocus = false) => LensPanel.show(ctx, uri, baseOf(uri), preserveFocus);

  // Watching: one watcher per .analysis folder, rebuilt when the folders change.
  let watchers: vscode.Disposable[] = [];
  let known = new Set<string>();
  let first = true;

  const rescan = async (): Promise<void> => {
    const found = await lenses.refresh();
    await settings.refresh();
    // A lens still being written reads as broken: it is not "known" yet, so
    // it opens once it is whole.
    const now = new Set(found.filter((f) => !f.broken).map((f) => f.uri.fsPath));
    if (!first && vscode.workspace.getConfiguration("patchlens").get<boolean>("autoOpen", true)) {
      const fresh = found.filter((f: LensFile) => !known.has(f.uri.fsPath) && !f.broken);
      for (const f of fresh) open(f.uri, true);
    }
    known = now;
    first = false;
  };

  // Rewatches run one after another: a settings change and a folder change at
  // once would otherwise both fill the list and double every watcher.
  let rewatching: Promise<void> = Promise.resolve();
  const rewatch = (): Promise<void> => (rewatching = rewatching.then(rewatchNow, rewatchNow));
  const timers: NodeJS.Timeout[] = [];
  const rewatchNow = async (): Promise<void> => {
    timers.forEach(clearTimeout);
    timers.length = 0;
    watchers.forEach((w) => w.dispose());
    watchers = [];
    for (const root of await analysisRoots()) {
      // Everything in a lens folder: the lens, commit notes, the pre-commit
      // file, the PR text, approvals — any of them redraws its tab.
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), "*/lens/**"));
      let timer: NodeJS.Timeout | undefined;
      // An agent writing a file can fire several events; settle first.
      const later = () => {
        clearTimeout(timer);
        timer = setTimeout(() => void rescan(), 300);
        timers.push(timer);
      };
      w.onDidCreate((uri) => { LensPanel.reloadIfOpen(uri); later(); });
      w.onDidDelete((uri) => { LensPanel.reloadIfOpen(uri); later(); });
      w.onDidChange((uri) => { LensPanel.reloadIfOpen(uri); later(); });
      watchers.push(w);
    }
    await rescan();
  };

  ctx.subscriptions.push(
    { dispose: () => watchers.forEach((w) => w.dispose()) },
    vscode.commands.registerCommand("patchlens.refresh", async () => { forgetDbtIndex(); await rewatch(); }),
    vscode.commands.registerCommand("patchlens.openLens", async (uri?: vscode.Uri) => {
      if (uri) return void open(uri);
      if (!lenses.all.length) await rescan();
      const pick = await vscode.window.showQuickPick(
        lenses.all.map((f) => ({ label: f.task ?? f.taskDir, description: f.title, detail: f.uri.fsPath, f })),
        { placeHolder: lenses.all.length ? "Which lens?" : "No lenses found" });
      if (pick) open(pick.f.uri);
    }),
    vscode.commands.registerCommand("patchlens.openLensFile", (item?: { lensUri?: vscode.Uri }) => {
      if (item?.lensUri) void vscode.window.showTextDocument(item.lensUri);
    }),
    vscode.commands.registerCommand("patchlens.addRoot", async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
        openLabel: "Look for lenses here", title: "A .analysis folder, or the folder that holds one",
      });
      if (!picked?.length) return;
      const cfg = vscode.workspace.getConfiguration("patchlens");
      const now = cfg.get<string[]>("analysisRoots") ?? [];
      const add = picked[0].fsPath;
      if (!now.map(expandHome).includes(add)) {
        await cfg.update("analysisRoots", [...now, add], vscode.ConfigurationTarget.Global);
      }
    }),
    vscode.commands.registerCommand("patchlens.toggleAutoOpen", async () => {
      const cfg = vscode.workspace.getConfiguration("patchlens");
      await cfg.update("autoOpen", !cfg.get<boolean>("autoOpen", true), vscode.ConfigurationTarget.Global);
    }),
    vscode.commands.registerCommand("patchlens.openSchema", () =>
      vscode.window.showTextDocument(vscode.Uri.joinPath(ctx.extensionUri, "schema", "lens.schema.json"))),
    vscode.commands.registerCommand("patchlens.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${ctx.extension.id}`)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("patchlens.analysisRoots")) void rewatch();
      else if (e.affectsConfiguration("patchlens")) void settings.refresh();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void rewatch()),
  );

  await rewatch();
  watchBuild(ctx);
}

/**
 * Version skew (the audit's gap, 2026-12-10): reinstalling PatchLens replaces
 * the files on disk, but this window keeps running the old build until it
 * reloads — and an approval from an old tab can disagree with the new CLI.
 * The installed build is in dist/build.json; when it differs from the one
 * running, say so once, with the button that fixes it, and put a banner in
 * every lens tab.
 */
function watchBuild(ctx: vscode.ExtensionContext): void {
  if (BUILD === "dev") return;
  const file = path.join(ctx.extensionPath, "dist", "build.json");
  let told = false;
  const look = () => {
    if (told) return;
    let installed: string | undefined;
    try { installed = (JSON.parse(readFileSync(file, "utf8")) as { build?: string }).build; } catch { return; }
    if (!installed || installed === BUILD) return;
    told = true;
    clearInterval(timer);
    LensPanel.announceSkew({ running: BUILD, installed });
    void vscode.window.showWarningMessage(
      `A newer PatchLens is installed (build ${installed}); this window still runs ${BUILD}. Approvals from it may not match the CLI — reload the window.`,
      "Reload Window",
    ).then((pick) => { if (pick) void vscode.commands.executeCommand("workbench.action.reloadWindow"); });
  };
  const timer = setInterval(look, 5000);
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) });
  look();
}

export function deactivate(): void {}
