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
import { readPlace, writePlace, type Place } from "./place";
import { readFileSync } from "node:fs";
import { LANGS, readLang, readLangOrUnknown, validLang, writeLang } from "./lang";
import { binDir, binOnPath, cliFile, installCli, installSkill, onPath, refreshInstalled, skillDir, type Outcome, type SetupPaths } from "./setup";
import { homedir } from "node:os";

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
        if (!timers.includes(timer)) timers.push(timer);
        // Only live timers are kept: the list grew by one per file event.
        for (let i = timers.length - 1; i >= 0; i--) if (timers[i] !== timer) { clearTimeout(timers[i]); timers.splice(i, 1); }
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
    vscode.commands.registerCommand("patchlens.chooseLang", async () => {
      const now = await readLang();
      const items = [...LANGS.map((l) => ({ label: l.name, description: l.code || undefined, code: l.code, picked: l.code === now })),
        { label: "Other…", description: "any language code", code: undefined as string | undefined, picked: false }];
      const pick = await vscode.window.showQuickPick(items, { title: "The language of a lens's explanations", placeHolder: `Now: ${now || "English"} — paths, names, code and terms stay English` });
      if (!pick) return;
      const code = pick.code ?? await vscode.window.showInputBox({ title: "Language code", prompt: "uk, de, pt-BR…", value: now, validateInput: (v) => (validLang(v.trim()) ? undefined : "a language code: uk, de, pt-BR") });
      if (code === undefined) return;
      await setLang(code.trim());
    }),
    vscode.commands.registerCommand("patchlens.openSchema", () =>
      vscode.window.showTextDocument(vscode.Uri.joinPath(ctx.extensionUri, "schema", "lens.schema.json"))),
    vscode.commands.registerCommand("patchlens.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${ctx.extension.id}`)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("patchlens.lensLanguage")) {
        const v = (vscode.workspace.getConfiguration("patchlens").get<string>("lensLanguage") ?? "").trim();
        void readLangOrUnknown().then((now) => (now === undefined || v === now ? settings.refresh() : setLang(v)));
      } else if (e.affectsConfiguration("patchlens.analysisRoots")) void rewatch();
      else if (e.affectsConfiguration("patchlens")) void settings.refresh();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void rewatch()),
    vscode.commands.registerCommand("patchlens.choosePlace", () => choosePlace(true)),
    vscode.commands.registerCommand("patchlens.installAgentTools", () => installAgentTools(ctx)),
  );

  /** One store, git config: the setting and the side panel both write it, and
   *  the setting is brought in line with it when VS Code starts. */
  async function setLang(code: string): Promise<void> {
    try { await writeLang(code); }
    catch (e) { void vscode.window.showErrorMessage(`PatchLens: ${e instanceof Error ? e.message : e}`); return; }
    const cfg = vscode.workspace.getConfiguration("patchlens");
    if ((cfg.get<string>("lensLanguage") ?? "") !== code) await cfg.update("lensLanguage", code || undefined, vscode.ConfigurationTarget.Global);
    await settings.refresh();
  }

  await rewatch();
  watchBuild(ctx);
  // Changed in a terminal (git config) since the last start: show that in the setting.
  // git not answering is not "no language": then his setting is left as it is.
  void readLangOrUnknown().then(async (now) => {
    if (now === undefined) return;
    const cfg = vscode.workspace.getConfiguration("patchlens");
    if ((cfg.get<string>("lensLanguage") ?? "") !== now) await cfg.update("lensLanguage", now || undefined, vscode.ConfigurationTarget.Global);
  });
  // An update moved the extension's folder: point our `patchlens` and skill at it.
  try { refreshInstalled(setupPaths(ctx), version(ctx)); } catch { /* a read-only home: the command says why */ }
  // First run with no .analysis anywhere: ask once where new lenses go.
  const placeAsked = !(await analysisRoots()).length && !(await readPlace()) && !ctx.globalState.get<boolean>("placeAsked")
    ? choosePlace(false).then((picked) => { if (picked) void ctx.globalState.update("placeAsked", true); })
    : Promise.resolve();
  // No `patchlens` anywhere: offer to install it and the skill — after the
  // place question, which would otherwise push this into the notification
  // centre unseen (seen on a fresh profile, 2026-12-22). Asked again next
  // start unless he answered.
  if (!onPath(process.env.PATH, process.platform) && !ctx.globalState.get<boolean>("agentToolsAsked")) {
    void placeAsked.then(() => vscode.window.showInformationMessage(
      "PatchLens: install the `patchlens` command and the lens skill, so your agent can write lenses?",
      "Install", "Not now",
    )).then((pick) => {
      if (pick) void ctx.globalState.update("agentToolsAsked", true);
      if (pick === "Install") void installAgentTools(ctx);
    });
  }
}

function setupPaths(ctx: vscode.ExtensionContext): SetupPaths {
  return { ext: ctx.extensionPath, home: homedir(), platform: process.platform };
}
function version(ctx: vscode.ExtensionContext): string {
  return String((ctx.extension.packageJSON as { version?: string }).version ?? "");
}

/**
 * The agent's half — the `patchlens` command and the skill — ships inside the
 * extension (IDEAS 10): the Marketplace installs nothing else. Files that are
 * not ours (a symlink into a checkout) are left alone and named.
 */
async function installAgentTools(ctx: vscode.ExtensionContext): Promise<void> {
  const p = setupPaths(ctx);
  let cli: Outcome, skill: Outcome;
  try { cli = installCli(p); skill = installSkill(p, version(ctx)); }
  catch (e) { void vscode.window.showErrorMessage(`PatchLens: could not install: ${e instanceof Error ? e.message : e}`); return; }
  const home = homedir();
  const short = (f: string) => (f.startsWith(home + path.sep) ? "~" + f.slice(home.length) : f);
  const say = (what: string, where: string, o: Outcome) =>
    o === "theirs" ? `${what}: ${where} is not PatchLens's own install, left as it is.` : `${what}: ${where} (${o === "same" ? "up to date" : o}).`;
  const lines = [say("Command", short(cliFile(p)), cli), say("Skill", short(skillDir(p)), skill)];
  if (cli !== "theirs" && !binOnPath(p, process.env.PATH)) {
    lines.push(`${short(binDir(p))} is not on PATH: add it in your shell profile, then open a new terminal.`);
  }
  lines.push("Other agents: point them at SKILL.md in that folder.");
  const warn = cli === "theirs" || skill === "theirs";
  void (warn ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(`PatchLens: ${lines.join(" ")}`);
}

const PLACE_CHOICES: { label: string; place: Place; detail: string }[] = [
  { label: "In each repository (hidden from git)", place: "repo",
    detail: "<repository>/.analysis, added to .git/info/exclude — a lens is never committed with the code" },
  { label: "One folder above the repositories", place: "beside",
    detail: "<folder holding the repositories>/.analysis — one place for tasks that span several repositories" },
];

/**
 * Where a new .analysis goes (IDEAS 34, his choice 2026-12-14). A lens's paths
 * start at the folder holding .analysis, so it can only sit beside the code:
 * in the repository, or one folder above. Saved for the CLI too
 * (~/.config/patchlens/config.json); `patchlens init` creates the folder.
 */
async function choosePlace(fromCommand: boolean): Promise<boolean> {
  const now = await readPlace();
  // One list for both: on first run a notification hid itself in the
  // notification centre before anyone saw it, its buttons cut short (found
  // while taking the guide's screenshots).
  const it = await vscode.window.showQuickPick(
    PLACE_CHOICES.map((c) => ({ ...c, description: c.place === now ? "current" : undefined })),
    {
      title: fromCommand ? "Where should agents put new lenses?" : "PatchLens: where should agents put new lenses? (Esc: decide later)",
      placeHolder: "An existing .analysis is always used first",
      ignoreFocusOut: !fromCommand,
    });
  const pick = it?.place;
  if (!pick) return false;
  await writePlace(pick);
  void vscode.window.showInformationMessage(`PatchLens: new lenses go ${pick === "repo" ? "into each repository, hidden from git" : "one folder above the repositories"}.`);
  return true;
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
