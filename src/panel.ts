// One lens, one editor tab.
//
// The tab (media/panel.ts) draws the lens; this side reads the file, turns
// markdown into HTML, and answers the tab's requests: "give me the code of
// tile X" (found and coloured only when a tile's code is first opened — a big
// lens should not resolve 300 symbols up front) and "open tile X in the
// editor" (scrolled, and the segment highlighted until the next click).

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { md } from "./markdown";
import { diffLines } from "diff";
import * as vscode from "vscode";
import { parseLens, type Group, type Lens, type Tile } from "./lens";
import { escapeHtml, highlight } from "./highlight";
import { dbtFile } from "./resolve/dbt";
import { lineageTiles, readLineage } from "./lineage";
import { BUILD } from "./build";
import { locate, type Located } from "./resolve/locate";
import { fileOutline, listDir } from "./tree";
import type { ApprovalState, CommitView, Stages, ToHost, ToTab, Touched, ViewCommit, ViewGroup, ViewLens, ViewTile } from "./messages";
import { addApproval, INDEX_KIND, judge, readApprovals, textHash } from "./approvals";
import { addInput, readInputs, replyInput, resolveInput } from "./inputs";
import { openPr } from "./prstate";
import { cleanOffsets, LAYOUT_FILE, readLayouts, writeLayout } from "./layout";
import { missingWhys, parseNote, readNotes, driftAcross, type CommitNote, type ReadNote } from "./commits";
import { branchOfTask, commitChanges, commitMessage, fileDiffText, headsOf, indexOf, lensCommits, localOnly, looseLines, pushTarget, reposOf, stagedChanges } from "./git";
import { renderUnified } from "./diffhtml";
import { inside } from "./resolve/paths";



export class LensPanel {
  private static open = new Map<string, LensPanel>();
  private lens?: Lens;
  private highlightDeco = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"),
    overviewRulerColor: new vscode.ThemeColor("editorOverviewRuler.findMatchForeground"),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
  });
  private disposables: vscode.Disposable[] = [];

  /** Open (or bring forward) the tab of the lens at `uri`. */
  static show(ctx: vscode.ExtensionContext, uri: vscode.Uri, base: string, preserveFocus = false): LensPanel {
    const key = uri.fsPath;
    const existing = LensPanel.open.get(key);
    if (existing) {
      existing.panel.reveal(undefined, preserveFocus);
      return existing;
    }
    const panel = vscode.window.createWebviewPanel("patchlens.lens", "Lens", { viewColumn: vscode.ViewColumn.Active, preserveFocus }, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, "dist"), vscode.Uri.joinPath(ctx.extensionUri, "media")],
    });
    panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, "media", "activity.svg");
    const p = new LensPanel(ctx, panel, uri, base);
    LensPanel.open.set(key, p);
    return p;
  }

  /** A newer build is installed than the one running: every open tab says so,
   *  and so does every tab opened later (until the window reloads). */
  static skew?: { running: string; installed: string };
  static announceSkew(s: { running: string; installed: string }): void {
    LensPanel.skew = s;
    for (const p of LensPanel.open.values()) p.post({ type: "skew", ...s });
  }

  /** A file of a lens changed on disk — the lens, a commit note, the
   *  pre-commit file, the PR text, an approval: redraw its tab, if open, once
   *  the agent has finished writing (several events, a half-written file). */
  static reloadIfOpen(uri: vscode.Uri): void {
    // The tab wrote it itself, right after he moved a card: nothing to redraw.
    if (path.basename(uri.fsPath) === LAYOUT_FILE) return;
    // The lens file itself: its own tab only. Anything else in the folder (a
    // note, an approval, git): every tab of that folder — two lenses of one
    // task used to leave the second one never redrawn (third audit, U4).
    const all = [...LensPanel.open.values()];
    const own = all.filter((x) => x.uri.fsPath === uri.fsPath);
    const hit = own.length ? own : all.filter((x) => uri.fsPath.startsWith(path.dirname(x.uri.fsPath) + path.sep));
    for (const p of hit) {
      clearTimeout(p.reloadTimer);
      p.reloadTimer = setTimeout(() => void p.load(), 250);
    }
  }

  private reloadTimer: NodeJS.Timeout | undefined;
  /** Each load gets a number; the tab echoes it, so a reply to an older lens is dropped. */
  private gen = 0;
  /** Loads run one after another: two at once could finish out of order. */
  private loading: Promise<void> = Promise.resolve();
  /** The editor holding the last highlight, cleared when another one is highlighted. */
  private lastEditor: vscode.TextEditor | undefined;

  private constructor(
    private ctx: vscode.ExtensionContext,
    private panel: vscode.WebviewPanel,
    private uri: vscode.Uri,
    private base: string,
  ) {
    panel.webview.html = this.html();
    this.disposables.push(
      panel.webview.onDidReceiveMessage((m) => this.onMessage(m)),
      panel.onDidDispose(() => this.dispose()),
      vscode.window.onDidChangeTextEditorSelection((e) => {
        // The highlight stays until the user clicks or types in that editor.
        if (e.kind === vscode.TextEditorSelectionChangeKind.Mouse || e.kind === vscode.TextEditorSelectionChangeKind.Keyboard) {
          e.textEditor.setDecorations(this.highlightDeco, []);
        }
      }),
      vscode.window.onDidChangeActiveColorTheme(() => this.post({ type: "recolour" })),
    );
  }

  /** Git changes the lens files do not show — a commit, a push, `git add` —
   *  redraw the tab too: each repository's HEAD, branches, remote branches and
   *  index are watched (the "Before push" count would go stale after a push). */
  private gitWatchers: vscode.Disposable[] = [];
  private async watchGit(): Promise<void> {
    if (this.gitWatchers.length || !this.lens) return;
    for (const r of await reposOf(this.base, this.lens.repos)) {
      const w = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(r.dir), ".git/{HEAD,index,packed-refs,refs/**}"));
      const again = () => LensPanel.reloadIfOpen(this.uri);
      w.onDidChange(again);
      w.onDidCreate(again);
      w.onDidDelete(again);
      this.gitWatchers.push(w);
    }
  }

  private dispose(): void {
    this.gitWatchers.forEach((w) => w.dispose());
    LensPanel.open.delete(this.uri.fsPath);
    this.highlightDeco.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  private post(m: ToTab): void {
    void this.panel.webview.postMessage(m);
  }

  load(): Promise<void> {
    this.loading = this.loading.then(() => this.loadNow()).catch((e) =>
      this.post({ type: "error", message: `The lens could not be drawn: ${(e as Error).message}` }));
    return this.loading;
  }

  private async loadNow(): Promise<void> {
    const gen = ++this.gen;
    let text: string;
    try {
      text = await fs.readFile(this.uri.fsPath, "utf8");
    } catch (e) {
      this.post({ type: "error", message: `Cannot read ${this.uri.fsPath}: ${(e as Error).message}` });
      return;
    }
    try {
      this.lens = parseLens(text, this.uri.fsPath);
    } catch (e) {
      this.post({ type: "error", message: `${path.basename(this.uri.fsPath)} is not a lens: ${(e as Error).message}` });
      return;
    }
    this.panel.title = this.lens.task ? `${this.lens.task} · lens` : `Lens · ${this.lens.title}`;
    const view = this.view(this.lens);
    view.touched = await this.touched(this.lens);
    view.lineage = await readLineage(this.base, lineageTiles(this.lens)).catch(() => undefined);
    view.commits = await this.commits(this.lens).catch(() => []);
    view.inputs = await readInputs(this.lensDir);
    view.layouts = await readLayouts(this.lensDir);
    void this.watchGit();
    view.stages = await this.stages(this.lens, view.commits, gen).catch(() => ({ push: { state: "none" as const, why: "", target: "", commits: [] } }));
    this.post({ type: "lens", lens: view, gen });
    if (LensPanel.skew) this.post({ type: "skew", ...LensPanel.skew });
  }

  private view(lens: Lens): ViewLens {
    const tile = (t: Tile): ViewTile => ({
      id: t.id,
      title: t.title,
      summary: md.renderInline(t.summary),
      details: t.details ? md.render(t.details) : undefined,
      where: t.path ? `${t.path}${t.symbol ? " › " + t.symbol : ""}` : t.dbt ? `dbt › ${t.dbt}${t.symbol ? " › " + t.symbol : ""}` : undefined,
      status: t.status,
      hasCode: !!(t.path || t.dbt),
      change: t.change ? { why: t.change.why ? md.renderInline(t.change.why) : undefined, diff: renderDiff(t.change.old ?? "", t.change.new) } : undefined,
      links: t.links.map((l) => ({ ...l, title: lens.byId.get(l.to)?.title ?? l.to })),
      tags: t.tags,
      tiles: t.tiles.map(tile),
    });
    const group = (g: Group): ViewGroup => ({
      id: g.id, title: g.title, summary: g.summary ? md.renderInline(g.summary) : undefined,
      open: g.open, groups: g.groups.map(group), tiles: g.tiles.map(tile),
    });
    return {
      title: lens.title, task: lens.task, created: lens.created, agent: lens.agent, lang: lens.lang, repos: lens.repos,
      extract: lens.extract ? md.render(lens.extract) : undefined,
      groups: lens.groups.map(group), problems: lens.problems,
      file: this.uri.fsPath, tileCount: lens.byId.size,
      baseName: path.basename(this.base), touched: [], groupTitles: lens.groups.map((g) => g.title), commits: [],
      stages: { push: { state: "none", why: "", target: "", commits: [] } }, inputs: [],
    };
  }

  private notes: ReadNote[] = [];
  private commitList: ViewCommit[] = [];

  /** The task's commits in each of its repositories, with whether a note exists. */
  private async commits(lens: Lens): Promise<ViewCommit[]> {
    this.notes = await readNotes(path.dirname(this.uri.fsPath));
    const out: ViewCommit[] = [];
    for (const r of await reposOf(this.base, lens.repos)) {
      for (const c of await lensCommits(r.dir, lens.task, lens.since.get(r.name), lens.until.get(r.name))) {
        const n = this.noteFor(c.sha);
        out.push({ repo: r.name, sha: c.sha, short: c.short, subject: c.subject, date: c.date, time: c.time, pushed: c.pushed,
          noted: !!n, missing: n ? missingWhys(n).length : 0 });
      }
    }
    this.commitList = out;
    return out;
  }

  private noteFor(sha: string) {
    return this.notes.find((n) => n.note && (sha.startsWith(n.note.commit) || n.note.commit.startsWith(sha)))?.note;
  }

  private get lensDir(): string { return path.dirname(this.uri.fsPath); }

  /** Where the task stands: pre-commit, the push and its approval, the PR. */
  private async stages(lens: Lens, commits: ViewCommit[], gen: number): Promise<Stages> {
    const dir = this.lensDir;
    const approvals = await readApprovals(dir);
    const { heads, index, prText, pre: preHash } = await this.now(lens);
    const state = (kind: "commit" | "push" | "pr", needed: boolean): { state: ApprovalState; why: string } => {
      const v = judge(approvals, kind, heads, { index: kind === "commit" ? index : undefined, text: kind === "pr" ? prText : undefined, pre: kind === "commit" ? preHash : undefined });
      if (v.ok) return { state: "approved", why: v.why };
      // Reworked since his no: his turn again, with the old reason in view.
      if (v.reworked) return { state: "waiting", why: `reworked since you rejected it ("${v.rejected}")` };
      if (v.rejected !== undefined) return { state: "rejected", why: v.rejected };
      if (v.approval) return { state: "stale", why: v.why };
      return { state: needed ? "waiting" : "none", why: needed ? "the agent waits for your approval" : "" };
    };
    const unpushed = commits.filter((c) => !c.pushed);
    const repos = await reposOf(this.base, lens.repos);
    const target = repos.length ? await pushTarget(repos[0].dir) : { branch: "", upstream: "" };
    const local = await localOnly(repos);
    const stages: Stages = {
      push: local
        ? { state: "none", why: "", target: "no remote — the commits stay local", commits: unpushed.map((c) => `${c.short} ${c.subject}`), local }
        : { ...state("push", unpushed.length > 0), target: `${target.branch} → ${target.upstream}`, commits: unpushed.map((c) => `${c.short} ${c.subject}`) },
    };
    try {
      const read = parseNote(await fs.readFile(path.join(dir, "precommit.yaml"), "utf8"), { commit: "staged" });
      const pre = read.note;
      if (!pre) {
        // Shown, not hidden: a file that does not parse is a pre-commit he cannot see yet.
        stages.precommit = { changes: 0, missing: 0, ...state("commit", true), broken: read.problems[0] ?? "unreadable" };
      } else {
        // A file that lists no changes while something is staged is a
        // pre-commit he cannot see — drawn, with the difference named, never
        // skipped (fourth audit, A4). An empty one with nothing staged is a leftover.
        const drift = await this.drift(pre, lens);
        if (pre.changes.length || drift) stages.precommit = { changes: pre.changes.length, missing: missingWhys(pre).length, ...state("commit", true), drift };
      }
    } catch { /* nothing staged for review */ }
    this.drawn = { gen, heads, index, prText, pre: preHash, drift: stages.precommit?.broken ? `precommit.yaml does not parse` : stages.precommit?.drift };
    try {
      const pr = await fs.readFile(path.join(dir, "pr.md"), "utf8");
      const [first, ...rest] = pr.split("\n");
      stages.pr = { ...state("pr", true), title: first.replace(/^#\s*/, ""), html: md.render(rest.join("\n")), base: "the default branch" };
    } catch { /* no PR text yet */ }
    // Already open on the remote: its own state, whatever moved since the
    // approval that opened it (idea 39).
    // The PR of the task's own branch only: two lenses over one repository
    // showed the PR of whatever branch was checked out (his report, 2026-12-17).
    const opened = await openPr(dir, repos[0]?.dir ?? "", branchOfTask(target.branch, lens.task) ? target.branch : "");
    if (opened) stages.pr = { ...(stages.pr ?? { why: "", title: "", html: "", base: "" }), state: "none", opened };
    return stages;
  }

  /** What the last drawing showed: the approval binds this, not the state at the click. */
  private drawn?: { gen: number; heads: Record<string, string>; index: Record<string, string>; prText?: string; pre?: string; drift?: string };

  private async now(lens: Lens) {
    return {
      heads: await headsOf(this.base, lens.repos),
      index: await indexOf(this.base, lens.repos),
      prText: await fs.readFile(path.join(this.lensDir, "pr.md"), "utf8").catch(() => undefined),
      pre: textHash(await fs.readFile(path.join(this.lensDir, "precommit.yaml"), "utf8").catch(() => undefined)),
    };
  }

  /** Staged now vs described in precommit.yaml, by file and symbol, in every
   *  repository of the lens: what is staged in another one was never shown
   *  to him (third audit, G2). "" when they match. */
  private async drift(pre: CommitNote, lens: Lens): Promise<string | undefined> {
    const all = await Promise.all((await reposOf(this.base, lens.repos)).map(async (r) => ({ name: r.name, staged: await stagedChanges(r.dir) })));
    return driftAcross(all, pre) || undefined;
  }

  /** He pressed "Reject" with a reason: recorded like an approval — what he
   *  saw, when — so the agent's wait wakes with it and nothing is acted on.
   *  Not refused when the lens moved: a no to an older state is still a no. */
  private async reject(kind: "commit" | "pr", _gen: number, reason: string): Promise<void> {
    if (!this.lens || !reason.trim()) return;
    const shown = this.drawn;
    await addApproval(this.lensDir, {
      kind, at: new Date().toISOString(), heads: shown?.heads ?? {}, commits: this.commitList.filter((c) => !c.pushed).map((c) => c.short),
      text: kind === "pr" ? shown?.prText : undefined,
      index: kind === "commit" ? shown?.index : undefined, indexKind: kind === "commit" ? INDEX_KIND : undefined,
      pre: kind === "commit" ? shown?.pre : undefined,
      build: BUILD, rejected: { reason: reason.trim() },
    });
    await this.load();
  }

  /** He pressed "Approve" on drawing `gen`: record exactly what that drawing
   *  showed — and refuse if anything moved since, so he never approves a state
   *  he did not see. The agent acts on it; PatchLens never commits or pushes. */
  private async approve(kind: "commit" | "push" | "pr", gen: number): Promise<void> {
    if (!this.lens) return;
    const shown = this.drawn;
    const refuse = (why: string) => {
      void vscode.window.showWarningMessage(`PatchLens: not recorded — ${why}. The lens is redrawn: look again, then approve.`);
      return this.load();
    };
    if (!shown || shown.gen !== gen || gen !== this.gen) return refuse("the lens changed after it was drawn");
    if (LensPanel.skew) return refuse("a newer PatchLens is installed than this window runs — reload the window first");
    const now = await this.now(this.lens);
    const same = (a: Record<string, string>, b: Record<string, string>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
    if (!same(now.heads, shown.heads)) return refuse("a repository moved to another commit");
    if (kind === "commit" && !same(now.index, shown.index)) return refuse("what is staged changed");
    if (kind === "commit" && shown.drift) return refuse(`what is staged is not what the agent described (${shown.drift})`);
    if (kind === "commit" && now.pre !== shown.pre) return refuse("the agent changed the whys in precommit.yaml");
    if (kind === "pr" && (shown.prText === undefined || now.prText !== shown.prText)) return refuse("the PR text changed");
    const commits = this.commitList.filter((c) => !c.pushed).map((c) => c.short);
    await addApproval(this.lensDir, {
      kind, at: new Date().toISOString(), heads: shown.heads, commits,
      text: kind === "pr" ? shown.prText : undefined,
      index: kind === "commit" ? shown.index : undefined, indexKind: kind === "commit" ? INDEX_KIND : undefined,
      pre: kind === "commit" ? shown.pre : undefined,
      build: BUILD,
    });
    await this.load();
  }

  /** The pre-commit view: what is staged, with the agent's whys. */
  private async sendStaged(gen: number): Promise<void> {
    let pre;
    try { pre = parseNote(await fs.readFile(path.join(this.lensDir, "precommit.yaml"), "utf8"), { commit: "staged" }).note; } catch { /* none */ }
    const repo = pre?.repo ?? "";
    const data: CommitView = {
      sha: "staged", short: "staged", repo, subject: "Staged, not committed yet",
      why: pre?.why ? md.renderInline(pre.why) : "", message: [], trailers: [],
      changes: (pre?.changes ?? []).map((c) => {
        const tile = c.tile && this.lens?.byId.get(c.tile);
        return {
          id: `chg:staged:${c.path}#${c.symbol ?? ""}`, sha: "staged", short: "staged", repo,
          file: repo ? `${repo}/${c.path}` : c.path, path: c.path, symbol: c.symbol, kind: c.kind,
          added: c.added, removed: c.removed, why: c.why ? md.renderInline(c.why) : "",
          tile: tile ? c.tile : undefined, tileTitle: tile ? tile.title : undefined, uses: c.uses,
        };
      }),
    };
    this.post({ type: "commit", gen, data });
  }

  /** A commit's changes per symbol from git, with the note's whys and tiles. */
  private async sendCommit(repo: string, sha: string, gen: number): Promise<void> {
    // Only a commit the host itself listed: the tab's message is not trusted
    // with a revision or a folder (third audit, S1).
    if (!this.commitList.some((c) => c.repo === repo && c.sha === sha)) return;
    const dir = repo ? path.join(this.base, repo) : this.base;
    const note = this.noteFor(sha);
    const changes = await commitChanges(dir, sha);
    const msg = await commitMessage(dir, sha);
    const key = (p: string, s?: string) => `${p}#${s ?? ""}`;
    const why = new Map((note?.changes ?? []).map((c) => [key(c.path, c.symbol), c]));
    const short = sha.slice(0, 7);
    const data: CommitView = {
      sha, short, repo,
      subject: this.commitList.find((c) => c.sha === sha)?.subject ?? note?.subject ?? "",
      why: note?.why ? md.renderInline(note.why) : "",
      message: msg.body.map((p) => escapeHtml(p)), trailers: msg.trailers,
      changes: changes.map((c) => {
        const n = why.get(key(c.path, c.symbol));
        const tile = n?.tile && this.lens?.byId.get(n.tile);
        return {
          id: `chg:${short}:${c.path}#${c.symbol ?? ""}`, sha, short, repo,
          file: repo ? `${repo}/${c.path}` : c.path, path: c.path,
          symbol: c.symbol, kind: c.kind, added: c.added, removed: c.removed, lines: c.lines,
          why: n?.why ? md.renderInline(n.why) : "",
          tile: tile ? n!.tile : undefined, tileTitle: tile ? tile.title : undefined, uses: n?.uses,
        };
      }),
    };
    this.post({ type: "commit", gen, data });
  }

  /** The diff of one change: the file's hunks that touch the symbol's lines. */
  private async sendDiff(m: Extract<ToHost, { type: "diff" }>): Promise<void> {
    const known = m.sha === "staged"
      ? (await reposOf(this.base, this.lens?.repos ?? [])).some((r) => r.name === m.repo)
      : this.commitList.some((c) => c.repo === m.repo && c.sha === m.sha);
    if (!known) return;
    const dir = m.repo ? path.join(this.base, m.repo) : this.base;
    const text = await fileDiffText(dir, m.sha, m.path, 3);
    this.post({ type: "diff", gen: m.gen, key: m.key, html: renderUnified(text, m.start, m.end) });
  }

  /** Every tile that names code, with its file and its top-level group. */
  private async touched(lens: Lens): Promise<Touched[]> {
    const out: Touched[] = [];
    const visit = async (t: Tile, group: number) => {
      let file = t.path;
      if (!file && t.dbt) {
        const abs = await dbtFile(this.base, t.dbt);
        if (abs) file = path.relative(this.base, abs);
      }
      if (file) out.push({ id: t.id, file: file.split(path.sep).join("/"), symbol: t.symbol, group, status: t.status, title: t.title });
      for (const c of t.tiles) await visit(c, group);
    };
    const walk = async (g: Group, top: number) => {
      for (const t of g.tiles) await visit(t, top);
      for (const c of g.groups) await walk(c, top);
    };
    for (let i = 0; i < lens.groups.length; i++) await walk(lens.groups[i], i);
    return out;
  }

  private async onMessage(m: ToHost): Promise<void> {
    try {
      await this.handle(m);
    } catch (e) {
      void vscode.window.showWarningMessage(`PatchLens: ${(e as Error).message}`);
    }
  }

  private async handle(m: ToHost): Promise<void> {
    switch (m.type) {
      case "ready": return this.load();
      case "list": {
        this.post({ type: "list", gen: m.gen, path: m.path, entries: await listDir(this.base, m.path) });
        return;
      }
      case "outline": {
        const r = await fileOutline(this.base, m.path);
        this.post({ type: "outline", gen: m.gen, path: m.path, nodes: r.nodes, via: r.via });
        return;
      }
      case "openAt": return this.openAt(m.path, m.line, m.end, typeof m.symbol === "string" ? m.symbol : undefined,
        typeof m.sha === "string" && typeof m.repo === "string" && typeof m.rel === "string" ? { sha: m.sha, repo: m.repo, rel: m.rel } : undefined);
      case "commit": return m.sha === "staged" ? this.sendStaged(m.gen) : this.sendCommit(m.repo, m.sha, m.gen);
      case "approve": return this.approve(m.kind, m.gen);
      case "reject": return this.reject(m.kind, m.gen, m.reason);
      case "comment": {
        if (!m.text.trim()) return;
        await addInput(this.lensDir, { phase: m.phase, target: m.target, where: m.where, text: m.text.trim(), ...(m.quote?.trim() ? { quote: m.quote.trim() } : {}) });
        return this.load();
      }
      case "reply": {
        if (!m.text.trim()) return;
        await replyInput(this.lensDir, m.id, m.text.trim());
        return this.load();
      }
      case "layout": {
        // From the tab: a key and numbers only, cleaned before they are written.
        if (typeof m.key !== "string" || !m.key || m.key.length > 300) return;
        const nodes = m.nodes === null ? null : cleanOffsets(m.nodes) ?? null;
        await writeLayout(this.lensDir, m.key, nodes);
        return;   // the tab already shows it; no redraw
      }
      case "resolve": {
        await resolveInput(this.lensDir, m.id);
        return this.load();
      }
      case "diff": return this.sendDiff(m);
      case "code": return this.sendCode(m.id, m.gen, m.colour);
      case "open": return this.openInEditor(m.id);
      case "reload": return void vscode.commands.executeCommand("workbench.action.reloadWindow");
      case "raw": {
        await showOnce(await vscode.workspace.openTextDocument(this.uri), false);
        return;
      }
    }
  }

  private async resolve(id: string): Promise<{ tile: Tile; at: Located } | { problem: string }> {
    const tile = this.lens?.byId.get(id);
    if (!tile) return { problem: `no tile '${id}'` };
    const at = await locate(tile, this.base);
    return "doc" in at ? { tile, at } : at;
  }

  private async sendCode(id: string, gen: number, colour?: number): Promise<void> {
    const r = await this.resolve(id);
    if (!("at" in r)) {
      this.post({ type: "code", gen, colour, id, problem: r.problem });
      return;
    }
    const { at } = r;
    const max = vscode.workspace.getConfiguration("patchlens").get<number>("maxSnippetLines", 200);
    const start = at.block?.start ?? 0;
    const fullEnd = at.block?.end ?? at.doc.lineCount - 1;
    const end = Math.min(fullEnd, start + max - 1);
    const code = at.doc.getText(new vscode.Range(start, 0, end, at.doc.lineAt(end).text.length));
    const dark = vscode.window.activeColorTheme.kind !== vscode.ColorThemeKind.Light
      && vscode.window.activeColorTheme.kind !== vscode.ColorThemeKind.HighContrastLight;
    let html: string;
    try {
      html = await highlight(code, at.doc.languageId, dark, start + 1);
    } catch {
      html = `<pre class="plain">${escapeHtml(code)}</pre>`;
    }
    this.post({
      type: "code", gen, colour, id, html,
      lines: at.block ? `${start + 1}–${fullEnd + 1}` : `whole file, ${at.doc.lineCount} lines`,
      cut: fullEnd > end ? fullEnd - end : 0,
      via: at.via, problem: at.problem,
    });
  }

  private async openInEditor(id: string): Promise<void> {
    const r = await this.resolve(id);
    if (!("at" in r)) {
      void vscode.window.showWarningMessage(`PatchLens: ${r.problem}`);
      return;
    }
    const { at } = r;
    const editor = await showOnce(at.doc, false);
    if (!at.block) return;
    const range = new vscode.Range(at.block.start, 0, at.block.end, at.doc.lineAt(at.block.end).text.length);
    editor.selection = new vscode.Selection(range.start, range.start);
    editor.revealRange(range, range.end.line - range.start.line < 40 ? vscode.TextEditorRevealType.InCenter : vscode.TextEditorRevealType.AtTop);
    this.highlight(editor, range);
    if (at.problem) void vscode.window.showWarningMessage(`PatchLens: ${at.problem}`);
  }

  /** Open a file from the tree or a change card: at the symbol as the file
   *  is now when one is named (a pre-commit card has no lines; a commit's
   *  lines may have moved since), else at the lines given. */
  private async openAt(rel: string, line?: number, end?: number, symbol?: string, change?: { sha: string; repo: string; rel: string }): Promise<void> {
    const abs = inside(this.base, rel);
    if (!abs) return;   // the webview only ever sends paths from the tree, which are inside
    let doc: vscode.TextDocument;
    try {
      doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
    } catch {
      void vscode.window.showWarningMessage(`PatchLens: ${rel} is gone`);
      return;
    }
    if (symbol) {
      const at = await locate({ id: "", title: "", summary: "", path: rel, symbol, status: "context", links: [], tags: [], tiles: [] } satisfies Tile, this.base);
      if ("block" in at && at.block) { line = at.block.start; end = at.block.end; }
    }
    // A file-level change: its changed lines outside every block, from git —
    // the commit's, or the staging. Only a commit of this lens, only a
    // repository of it (the tab's values are not trusted as git arguments).
    let ranges: vscode.Range[] = [];
    if (!symbol && change && this.lens) {
      const known = change.sha === "staged" || this.commitList.some((c) => c.sha === change.sha);
      const repo = (await reposOf(this.base, this.lens.repos)).find((r) => r.name === change.repo);
      if (known && repo) {
        const loose = await looseLines(repo.dir, change.sha, change.rel, doc.getText()).catch(() => []);
        ranges = loose.map((r) => new vscode.Range(r.start - 1, 0, r.end - 1, doc.lineAt(Math.min(r.end - 1, doc.lineCount - 1)).text.length));
      }
    }
    const editor = await showOnce(doc, true);
    if (ranges.length) {
      editor.selection = new vscode.Selection(ranges[0].start, ranges[0].start);
      editor.revealRange(ranges[0], vscode.TextEditorRevealType.InCenter);
      this.highlight(editor, ranges);
      return;
    }
    if (line === undefined) return;
    const last = Math.min(end ?? line, doc.lineCount - 1);
    const range = new vscode.Range(line, 0, last, doc.lineAt(last).text.length);
    editor.selection = new vscode.Selection(range.start, range.start);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    this.highlight(editor, range);
  }

  private highlight(editor: vscode.TextEditor, range: vscode.Range | vscode.Range[]): void {
    if (this.lastEditor && this.lastEditor !== editor) this.lastEditor.setDecorations(this.highlightDeco, []);
    editor.setDecorations(this.highlightDeco, Array.isArray(range) ? range : [range]);
    this.lastEditor = editor;
  }

  private html(): string {
    const w = this.panel.webview;
    const js = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, "dist", "panel.js"));
    const css = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, "media", "panel.css"));
    const nonce = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    // Shiki colours tokens with style="" attributes, hence 'unsafe-inline' for
    // styles. Scripts stay locked to our one file.
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${w.cspSource} data:; style-src ${w.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${css}"></head>
<body><div id="app"><p class="loading">Reading the lens…</p></div>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
  }
}

/** A proposed change as +/- lines. Plain text on purpose: the point is what
 *  changes, and colours of syntax would compete with the colours of change. */
function renderDiff(oldText: string, newText: string): string {
  const rows: string[] = [];
  for (const part of diffLines(oldText.replace(/\n?$/, "\n"), newText.replace(/\n?$/, "\n"))) {
    const cls = part.added ? "add" : part.removed ? "del" : "same";
    const sign = part.added ? "+" : part.removed ? "−" : " ";
    for (const line of part.value.replace(/\n$/, "").split("\n")) {
      rows.push(`<div class="${cls}"><span class="sign">${sign}</span>${escapeHtml(line) || " "}</div>`);
    }
  }
  return `<div class="diff">${rows.join("")}</div>`;
}

/**
 * Show a document beside the lens — once. A second click must not open a
 * second tab: once the file is open, the focus is in its column, and "beside"
 * from there is yet another column. So a document already visible is shown
 * where it is.
 */
async function showOnce(doc: vscode.TextDocument, preview: boolean): Promise<vscode.TextEditor> {
  const there = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === doc.uri.toString());
  return vscode.window.showTextDocument(doc, { viewColumn: there?.viewColumn ?? vscode.ViewColumn.Beside, preview });
}
