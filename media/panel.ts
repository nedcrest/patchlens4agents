// The lens tab: draws what the extension sends, asks it for code on demand.
//
// Layout, top to bottom: header (task, title, tools), problems if any, the
// extract, then groups as dropdowns, each with a grid of tiles. A tile shows
// its title, where it is, and its caption; clicking it opens the tile across
// the full row (details, proposed change, child tiles). Code is a separate
// toggle, closed by default — the caption is the point, code is one click away.
//
// What is open survives reloads (the agent rewriting the file) through the
// webview's state.

import type { CodeReply, CommitView, Entry, Input, ToHost, ToTab, Touched, ViewChange, ViewCommit, ViewGroup, ViewLens, ViewTile } from "../src/messages";
import type { OutlineNode } from "../src/resolve/symbols";
import { flowLayout, type FlowEdge } from "../src/flow";
import type { Lineage } from "../src/lineage";

declare function acquireVsCodeApi(): {
  postMessage(m: unknown): void;
  getState(): State | undefined;
  setState(s: State): void;
};

interface State {
  open: string[]; code: string[]; groups: Record<string, boolean>; filter: string;
  /** Tree: open folders ("d:"), files ("f:") and symbols ("s:file#a.b"). */
  treeOpen: string[]; treeOnly: boolean; treeSeed: string; treeHidden: boolean;
  /** Pixel widths from the sliders: a tile's minimum width, the tree's width. */
  tileW: number; treeW: number;
  /** Changes in a commit / pre-commit / before-push view: by file (A–Z) or by dependency, with arrows. */
  layout: "files" | "logic";
  /** Logical layout: the space between columns, in pixels (his ask: it was all bunched up). */
  flowGap: number;
  /** dbt lineage: the same, its own — the graph is wider and its cards smaller. */
  lineGap: number;
  /** Tree text size as a multiple of the UI text. */
  treeScale: number;
  /** The tile looked at last, marked in both views. */
  selected: string;
  /** "analysis", a commit sha, or "prepush". */
  view: string;
  /** The change whose diff is in the bottom drawer, and the drawer's height. */
  drawer: string;
  drawerH: number;
  /** The commit message block open in commit views. */
  messageOpen: boolean;
  /** All commits shown on the timeline, not only the last two. */
  commitsOpen: boolean;

}

const vscode = acquireVsCodeApi();
/** Every message to the extension goes through here, typed. */
const send = (m: ToHost) => vscode.postMessage(m);
const state: State = {
  open: [], code: [], groups: {}, filter: "", treeOpen: [], treeOnly: false, treeSeed: "", treeHidden: false, selected: "", tileW: 340, treeW: 460, treeScale: 1.5, view: "analysis", drawer: "", drawerH: 340, messageOpen: true, commitsOpen: false, layout: "files", flowGap: 160, lineGap: 70, 
  ...(vscode.getState() ?? {}),
};
const save = () => vscode.setState(state);

const app = document.getElementById("app")!;
let lens: ViewLens | undefined;
/** Fetched code by tile id; cleared when the lens reloads. */
const codeCache = new Map<string, CodeReply>();
/** Code asked for and not answered yet: one request per tile, however often it redraws. */
const codePending = new Set<string>();
/** The colour epoch of highlighted code: a theme change moves it, and code replies from before are dropped. */
let colour = 0;
/** The host's number for the lens on screen; replies for another one are dropped. */
let gen = 0;


// ─────────────────────────────── helpers ───────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** HTML made by the extension from markdown-it with raw HTML disabled. */
function htmlEl(tag: "div" | "span" | "p" | "li", cls: string, html: string): HTMLElement {
  const e = el(tag, cls);
  e.innerHTML = html;
  return e;
}

/** A width slider bound to a CSS variable; the value is remembered. */
function slider(label: string, title: string, key: "tileW" | "treeW" | "treeScale" | "flowGap" | "lineGap", min: number, max: number, step = 10): HTMLElement {
  const box = el("label", "slider");
  box.title = title;
  const input = el("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(state[key]);
  input.addEventListener("input", () => {
    state[key] = Number(input.value);
    applyWidths();
    save();
  });
  box.append(el("span", undefined, label), input);
  return box;
}

function applyWidths(): void {
  document.documentElement.style.setProperty("--tileW", `${state.tileW}px`);
  document.documentElement.style.setProperty("--treeW", `${state.treeW}px`);
  document.documentElement.style.setProperty("--treeScale", String(state.treeScale ?? 1.5));
  const g = state.flowGap ?? 160;
  document.documentElement.style.setProperty("--flowGap", `${g}px`);
  // Rows open up with the columns, less: arrows run sideways more than down.
  document.documentElement.style.setProperty("--flowRowGap", `${Math.round(Math.max(12, g / 4))}px`);
  const lg = state.lineGap ?? 70;
  document.documentElement.style.setProperty("--lineGap", `${lg}px`);
  document.documentElement.style.setProperty("--lineRowGap", `${Math.round(Math.max(10, lg / 4))}px`);
  window.dispatchEvent(new Event("flow-redraw"));
}
applyWidths();

function button(label: string, title: string, onClick: (e: MouseEvent) => void, cls = ""): HTMLButtonElement {
  const b = el("button", `btn ${cls}`.trim(), label);
  b.title = title;
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
  return b;
}

const toggleIn = (list: string[], id: string, on: boolean) => {
  const i = list.indexOf(id);
  if (on && i < 0) list.push(id);
  if (!on && i >= 0) list.splice(i, 1);
};

function iconFor(t: ViewTile): string {
  if (!t.hasCode) return "◇";
  const w = t.where ?? "";
  if (w.startsWith("dbt ›")) return "▤";
  if (/\.py\b/.test(w)) return "Py";
  if (/\.kts?\b/.test(w)) return "Kt";
  if (/\.sql\b/.test(w)) return "SQL";
  if (/\.ya?ml\b/.test(w)) return "Y";
  return "‹›";
}

// ─────────────────────────────── render ───────────────────────────────

/** A newer build is installed than this window runs (host's `skew`). */
let skew: { running: string; installed: string } | undefined;

/** The banner: kept outside #app's redraws, at the very top. */
function showSkew(): void {
  if (!skew || document.getElementById("skew")) return;
  const b = el("div", "skew warn");
  b.id = "skew";
  b.setAttribute("role", "alert");
  b.appendChild(el("span", undefined,
    `A newer PatchLens is installed (${skew.installed}); this window still runs ${skew.running}. Approve after reloading — an approval from the old build may not match the CLI.`));
  b.appendChild(button("Reload Window", "Reload this VS Code window to run the new build", () => send({ type: "reload" }), "approve-btn"));
  document.body.insertBefore(b, document.body.firstChild);
}

function render(): void {
  if (!lens) return;
  stopRedraws();
  app.textContent = "";
  // Spelling, hyphenation and screen readers follow the lens's prose language.
  document.documentElement.lang = lens.lang ?? "en";

  const head = el("header", "head");
  const line = el("div", "head-line");
  if (lens.task) line.appendChild(el("span", "task", lens.task));
  line.appendChild(el("h1", undefined, lens.title));
  head.appendChild(line);
  const meta = [lens.created, lens.agent, `${lens.tileCount} tiles`, lens.repos.length ? lens.repos.join(", ") : ""].filter(Boolean);
  head.appendChild(el("div", "meta", meta.join(" · ")));
  // Also before the first commit: that is exactly when the first commit waits for him.
  if (lens.commits.length || lens.stages.precommit || lens.stages.pr) head.appendChild(stripEl());

  const tools = el("div", "tools");
  const filter = el("input", "filter");
  filter.type = "search";
  filter.placeholder = "Filter tiles…";
  filter.value = state.filter;
  filter.addEventListener("input", () => {
    const was = state.filter.trim();
    state.filter = filter.value;
    save();
    // Cleared: groups go back to how the user left them.
    if (was && !state.filter.trim()) renderMain();
    else applyFilter();
  });
  tools.appendChild(filter);
  tools.appendChild(button("Expand all", "Open every group and tile", () => setAll(true)));
  tools.appendChild(button("Collapse all", "Close every group, tile and code segment", () => setAll(false)));
  tools.appendChild(slider("Tiles", "How wide a tile is; wider tiles mean fewer per row", "tileW", 220, 1000));
  if (!state.treeHidden) {
    tools.appendChild(slider("Tree text", "How large the tree's text is", "treeScale", 0.8, 2, 0.05));
  }
  tools.appendChild(button(state.treeHidden ? "Show tree" : "Hide tree", "The project tree on the left: where each tile lives",
    () => { state.treeHidden = !state.treeHidden; save(); render(); }, "quiet"));
  // Named after the file it opens: agents write YAML, JSON still works.
  const format = /\.ya?ml$/i.test(lens.file) ? "YAML" : "JSON";
  tools.appendChild(button(format, `Open the lens file (${format})`, () => send({ type: "raw" }), "quiet"));
  head.appendChild(tools);
  app.appendChild(head);

  const layout = el("div", `layout${state.treeHidden ? " no-tree" : ""}`);
  const aside = el("aside", "tree");
  aside.id = "tree";
  const main = el("main");
  main.id = "main";
  layout.append(aside, treeSplitter(), main);
  app.appendChild(layout);
  document.documentElement.style.setProperty("--headH", `${head.offsetHeight}px`);
  if (!state.treeHidden) renderTree();
  renderMain();
}

/**
 * The tree's edge, dragged to resize it in real time (his ask: instead of a
 * "Tree" slider). Double-click: back to the default; arrow keys: 20 px.
 */
function treeSplitter(): HTMLElement {
  const bar = el("div", "splitter");
  bar.title = "Drag to resize the tree · double-click: default width";
  bar.tabIndex = 0;
  bar.setAttribute("role", "separator");
  bar.setAttribute("aria-orientation", "vertical");
  bar.setAttribute("aria-label", "Tree width");
  const set = (w: number) => {
    state.treeW = Math.round(Math.max(200, Math.min(window.innerWidth - 320, w)));
    bar.setAttribute("aria-valuenow", String(state.treeW));
    applyWidths();
  };
  bar.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = state.treeW;
    try { bar.setPointerCapture(e.pointerId); } catch { /* a synthetic event has no pointer to capture */ }
    document.body.classList.add("resizing");
    const move = (m: PointerEvent) => set(w0 + m.clientX - x0);
    const up = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing");
      save();
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  });
  bar.addEventListener("dblclick", () => { set(460); save(); });
  bar.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); set(state.treeW + (e.key === "ArrowLeft" ? -20 : 20)); save(); }
  });
  return bar;
}

function renderMain(): void {
  if (!lens) return;
  const main = document.getElementById("main");
  if (!main) return render();
  stopRedraws();
  // The selection it belonged to is gone with the old drawing (fourth audit, C3).
  if (selPop) selPop.style.display = "none";
  const scroll = window.scrollY;
  main.textContent = "";
  if (inCommitView()) {
    renderCommitView(main);
    applyFilter();
    renderDrawer();
    window.scrollTo(0, scroll);
    return;
  }
  renderDrawer();   // leaving a commit view closes it

  if (lens.problems.length) {
    const d = el("details", "problems");
    d.appendChild(el("summary", undefined, `${lens.problems.length} problem${lens.problems.length > 1 ? "s" : ""} in the lens file`));
    const ul = el("ul");
    lens.problems.forEach((p) => ul.appendChild(el("li", undefined, p)));
    d.appendChild(ul);
    main.appendChild(d);
  }

  if (lens.extract) {
    const box = el("section", "extract");
    box.appendChild(el("div", "label", "In short"));
    box.appendChild(htmlEl("div", "md", lens.extract));
    main.appendChild(box);
  }

  if (lens.lineage) main.appendChild(lineageEl(lens.lineage));
  lens.groups.forEach((g, i) => main.appendChild(groupEl(g, 0, HUES[i % HUES.length])));
  applyFilter();
  window.scrollTo(0, scroll);
}

function countTiles(g: ViewGroup): number {
  const inTiles = (ts: ViewTile[]): number => ts.reduce((n, t) => n + 1 + inTiles(t.tiles), 0);
  return inTiles(g.tiles) + g.groups.reduce((n, c) => n + countTiles(c), 0);
}

/** One hue per top-level group; everything inside inherits it (CSS --hue)
 *  and fades with depth (--d), so what belongs to what shows at a glance. */
const HUES = [210, 150, 35, 280, 350, 185, 60, 320];

function groupEl(g: ViewGroup, depth: number, hue?: number): HTMLElement {
  const d = el("details", `group depth-${Math.min(depth, 3)}`);
  if (hue !== undefined) d.style.setProperty("--hue", String(hue));
  d.style.setProperty("--d", String(depth));
  d.dataset.group = g.id;
  d.open = state.groups[g.id] ?? g.open;
  d.addEventListener("toggle", () => {
    // Opened by the filter, not by the user: not remembered.
    if (state.filter.trim()) return;
    state.groups[g.id] = d.open;
    save();
  });
  const s = el("summary");
  s.appendChild(el("span", "g-title", g.title));
  s.appendChild(el("span", "count", String(countTiles(g))));
  if (g.summary) s.appendChild(htmlEl("span", "g-summary", g.summary));
  d.appendChild(s);
  const body = el("div", "group-body");
  if (g.tiles.length) body.appendChild(gridEl(g.tiles, depth + 1));
  g.groups.forEach((c) => body.appendChild(groupEl(c, depth + 1)));
  d.appendChild(body);
  return d;
}

function gridEl(tiles: ViewTile[], depth: number): HTMLElement {
  const grid = el("div", "grid");
  tiles.forEach((t) => grid.appendChild(tileEl(t, depth)));
  return grid;
}

function tileEl(t: ViewTile, depth: number): HTMLElement {
  const open = state.open.includes(t.id);
  const box = el("article", `tile st-${t.status}${open ? " open" : ""}${state.selected === t.id ? " sel" : ""}`);
  box.dataset.id = t.id;
  box.dataset.d = String(depth);
  box.style.setProperty("--d", String(depth));
  box.dataset.text = subtreeText(t);

  const top = el("div", "tile-top");
  top.appendChild(el("span", "kind", iconFor(t)));
  top.appendChild(el("h3", undefined, t.title));
  if (t.status !== "context") top.appendChild(el("span", `status ${t.status}`, t.status));
  box.appendChild(top);
  if (t.where) box.appendChild(el("div", "where", t.where));
  box.appendChild(htmlEl("p", "summary", t.summary));

  if (t.tags.length || t.links.length) {
    const chips = el("div", "chips");
    t.tags.forEach((tag) => chips.appendChild(el("span", "chip", tag)));
    t.links.forEach((l) => {
      const c = button(`${l.label ? l.label + " " : ""}→ ${l.title}`, `Go to ${l.title}`, () => goTo(l.to), "chip link");
      chips.appendChild(c);
    });
    box.appendChild(chips);
  }

  const bar = el("div", "bar");
  const expandable = !!(t.details || t.change || t.tiles.length);
  if (expandable) {
    const label = open ? "Less" : t.tiles.length ? `More · ${t.tiles.length} inside` : "More";
    bar.appendChild(button(label, "Details, proposed change, and what is inside", () => toggleTile(t.id)));
  }
  if (t.hasCode) {
    const codeOpen = state.code.includes(t.id);
    bar.appendChild(button(codeOpen ? "Hide code" : "Code", "Show the code segment here", () => toggleCode(t.id), codeOpen ? "on" : ""));
    bar.appendChild(button("Open in editor ↗", "Open the full file in a tab beside, scrolled to this segment and highlighted",
      () => { select(t.id); send({ type: "open", id: t.id }); }));
    bar.appendChild(button("Where ⌖", "Show where this lives in the project tree", () => select(t.id, true), "quiet"));
  }
  if (t.status === "proposed") bar.appendChild(commentButton(t.id));
  if (bar.childNodes.length) box.appendChild(bar);
  if (t.status === "proposed") box.appendChild(commentsEl(t.id, "plan", `${t.title}${t.where ? " — " + t.where : ""}`));

  if (t.hasCode && state.code.includes(t.id)) box.appendChild(codeEl(t.id));

  if (open) {
    if (t.details) box.appendChild(htmlEl("div", "details md", t.details));
    if (t.change) {
      const c = el("div", "change");
      c.appendChild(el("div", "label", "Proposed change"));
      if (t.change.why) c.appendChild(htmlEl("p", "why", t.change.why));
      c.appendChild(htmlEl("div", "", t.change.diff));
      box.appendChild(c);
    }
    if (t.tiles.length) box.appendChild(gridEl(t.tiles, depth + 1));
  }

  box.addEventListener("click", (e) => {
    // Clicks on the tile's own surface open it; selecting text does not.
    if ((e.target as HTMLElement).closest(".tile") !== box) return;
    if ((e.target as HTMLElement).closest("button, a, .code, .details, .change, .comments")) return;
    if (window.getSelection()?.toString()) return;
    if (expandable) toggleTile(t.id);
    else if (t.hasCode) toggleCode(t.id);
  });
  return box;
}

function codeEl(id: string): HTMLElement {
  const box = el("div", "code");
  const got = codeCache.get(id);
  if (!got) {
    box.appendChild(el("div", "pending", "Finding the code…"));
    if (!codePending.has(id)) {
      codePending.add(id);
      send({ type: "code", id, gen, colour });
    }
    return box;
  }
  if (got.problem) box.appendChild(el("div", "warn", got.problem));
  if (got.html) {
    const info = el("div", "code-info", `lines ${got.lines} · found by ${got.via}`);
    box.appendChild(info);
    box.appendChild(htmlEl("div", "code-body", got.html));
    if (got.cut) box.appendChild(el("div", "cut", `… ${got.cut} more lines — "Open in editor" for the rest`));
  }
  return box;
}

const stripTags = (h: string) => h.replace(/<[^>]+>/g, "");

/** What the filter searches: the tile and everything inside it. */
function subtreeText(t: ViewTile): string {
  return [t.title, t.where ?? "", stripTags(t.summary), t.tags.join(" "), ...t.tiles.map(subtreeText)].join(" ").toLowerCase();
}

// ─────────────────────────────── actions ───────────────────────────────

function toggleTile(id: string): void {
  toggleIn(state.open, id, !state.open.includes(id));
  select(id);
}

function toggleCode(id: string): void {
  toggleIn(state.code, id, !state.code.includes(id));
  select(id);
}

/** Mark a tile as the one looked at, in the tiles and in the tree. */
function select(id: string, scrollTree = false): void {
  const prev = state.selected;
  state.selected = id;
  save();
  if (prev && prev !== id) tileNode(prev)?.classList.remove("sel");
  rerenderTile(id);
  revealInTree(id, scrollTree);
}

function findTile(id: string, groups = lens?.groups ?? []): ViewTile | undefined {
  const inTiles = (ts: ViewTile[]): ViewTile | undefined => {
    for (const t of ts) {
      if (t.id === id) return t;
      const c = inTiles(t.tiles);
      if (c) return c;
    }
    return undefined;
  };
  for (const g of groups) {
    const hit = inTiles(g.tiles) ?? findTile(id, g.groups);
    if (hit) return hit;
  }
  return undefined;
}

function tileNode(id: string): HTMLElement | null {
  return app.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
}

function rerenderTile(id: string): void {
  const t = findTile(id);
  const old = tileNode(id);
  if (!t || !old) return renderMain();
  old.replaceWith(tileEl(t, Number(old.dataset.d ?? 1)));
  applyFilter();
}

/** Follow a link: open whatever hides the target, scroll to it, flash it. */
function goTo(id: string): void {
  // Parent tiles must be open for a nested tile to exist in the page.
  const parents = (ts: ViewTile[], trail: string[]): string[] | undefined => {
    for (const t of ts) {
      if (t.id === id) return trail;
      const r = parents(t.tiles, [...trail, t.id]);
      if (r) return r;
    }
    return undefined;
  };
  const walk = (gs: ViewGroup[]): string[] | undefined => {
    for (const g of gs) { const r = parents(g.tiles, []) ?? walk(g.groups); if (r) return r; }
    return undefined;
  };
  (walk(lens?.groups ?? []) ?? []).forEach((p) => toggleIn(state.open, p, true));
  if (state.filter) {
    state.filter = "";
    const box = app.querySelector<HTMLInputElement>("input.filter");
    if (box) box.value = "";
  }
  state.selected = id;
  save();
  renderMain();
  revealInTree(id, true);
  const node = tileNode(id);
  if (!node) return;
  for (let d = node.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  node.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "center" });
  node.classList.add("flash");
  setTimeout(() => node.classList.remove("flash"), 1600);
}

function setAll(on: boolean): void {
  const ids: string[] = [];
  const collect = (ts: ViewTile[]) => ts.forEach((t) => { if (t.details || t.change || t.tiles.length) ids.push(t.id); collect(t.tiles); });
  const groups = (gs: ViewGroup[]) => gs.forEach((g) => { state.groups[g.id] = on; collect(g.tiles); groups(g.groups); });
  groups(lens?.groups ?? []);
  state.open = on ? ids : [];
  if (!on) state.code = [];
  save();
  renderMain();
}

function applyFilter(): void {
  const q = state.filter.trim().toLowerCase();
  // Children before parents (reverse document order), so a parent sees which
  // of its children stay; `data-text` holds the whole subtree, so a match
  // inside a closed parent keeps the parent.
  Array.from(app.querySelectorAll<HTMLElement>(".tile")).reverse().forEach((t) => {
    t.classList.toggle("hidden", !!q && !(t.dataset.text ?? "").includes(q) && !t.querySelector(`.tile:not(.hidden)`));
  });
  // Deepest groups first, so a parent sees whether its children stayed.
  const groups = Array.from(app.querySelectorAll<HTMLDetailsElement>("details.group")).reverse();
  groups.forEach((g) => {
    const any = !!g.querySelector(".tile:not(.hidden)");
    g.classList.toggle("hidden", !!q && !any);
    if (q && any) g.open = true;
  });
}

// ─────────────────────────────── commits ───────────────────────────────
//
// The strip under the title: [Analysis] [each commit] [Before push]. A commit
// view shows a tile per change (per function / class): what git says changed,
// why (from the commit note), its diff, and the analysis tile it carries out.
// "Before push" gathers the changes of every commit not yet pushed under the
// analysis tiles they carry out. In both, the tree colours by kind of change.

const commitCache = new Map<string, CommitView>();
const commitPending = new Set<string>();
const diffCache = new Map<string, string>();
const diffPending = new Set<string>();

const KIND_HUES = [140, 40, 0];          // added, changed, removed
const KIND_NAMES = ["added", "changed", "removed"];
const kindIndex = (k: string) => Math.max(0, KIND_NAMES.indexOf(k));
const KIND_SIGN: Record<string, string> = { added: "+", changed: "~", removed: "−" };

const inCommitView = () => state.view !== "analysis";

/** The commits "Before push" covers: not pushed yet (all of them when there is no upstream). */
const prepushCommits = (): ViewCommit[] => (lens?.commits ?? []).filter((c) => !c.pushed);

function askCommit(c: ViewCommit): CommitView | undefined {
  const got = commitCache.get(c.sha);
  if (!got && !commitPending.has(c.sha)) {
    commitPending.add(c.sha);
    send({ type: "commit", repo: c.repo, sha: c.sha, gen });
  }
  return got;
}

/** What the tree marks: the analysis tiles, or the changes of the commit view. */
function treeTouched(): Touched[] {
  if (!lens) return [];
  if (!inCommitView()) return lens.touched;
  const list = state.view === "prepush" ? prepushCommits() : state.view === "staged" ? [stagedCommit()]
    : lens.commits.filter((c) => c.sha === state.view);
  return list.flatMap((c) => commitCache.get(c.sha)?.changes ?? []).map((ch) => ({
    id: ch.id, file: ch.file, symbol: ch.kind === "removed" ? undefined : ch.symbol,
    group: kindIndex(ch.kind), status: "context", title: `${KIND_SIGN[ch.kind]} ${ch.symbol ?? ch.path}`,
  }));
}

function stripEl(): HTMLElement {
  const wrap = el("div", "timeline");
  const box = el("nav", "strip");
  const st = lens?.stages;
  const go = (view: string) => {
    state.view = view;
    state.selected = "";
    state.drawer = "";        // a diff belongs to the view it was opened in
    save();
    indexTouched();
    render();
  };
  // Every stage says its state three ways — icon, words, colour — never by
  // colour alone (TIMELINE-RESEARCH.md, takeaway 1).
  const stage = (icon: string, label: string, title: string, view: string, cls: string) => {
    const x = button("", title, () => go(view), `strip-btn ${cls}${state.view === view ? " on" : ""}`);
    x.appendChild(el("span", "st-icon", icon));
    x.appendChild(el("span", "st-label", label));
    box.appendChild(x);
    return x;
  };
  const arrow = () => box.appendChild(el("span", "st-arrow", "›"));

  stage("◆", "Analysis", "The analysis: what the task touches and what is proposed", "analysis", "s-analysis");

  // Commits: done is quiet; a commit that owes whys says so. Past three they
  // fold into one chip showing the worst state, the last two stay in view.
  const commits = lens?.commits ?? [];
  const look = (c: ViewCommit) => (!c.noted ? { icon: "✗", cls: "s-nonote", say: "no note" }
    : c.missing ? { icon: "!", cls: "s-gaps", say: `${c.missing} why missing` }
    : c.pushed ? { icon: "↑", cls: "s-pushed", say: "pushed" } : { icon: "✓", cls: "s-done", say: "note ✓" });
  const shown = commits.length > 3 && !state.commitsOpen ? commits.slice(-2) : commits;
  if (commits.length) {
    arrow();
    if (commits.length > 3) {
      const worst = commits.some((c) => !c.noted) ? look(commits.find((c) => !c.noted)!)
        : commits.some((c) => c.missing) ? look(commits.find((c) => c.missing)!) : { icon: "✓", cls: "s-done", say: "" };
      const chip = button("", state.commitsOpen ? "Fold the commits" : "Show every commit", () => {
        state.commitsOpen = !state.commitsOpen; save(); render();
      }, `strip-btn s-group ${worst.cls}`);
      chip.appendChild(el("span", "st-icon", state.commitsOpen ? "▾" : "▸"));
      chip.appendChild(el("span", "st-label", `Commits · ${commits.length}${worst.say ? " · " + worst.say : ""}`));
      box.appendChild(chip);
    }
    for (const c of shown) {
      const l = look(c);
      const short = c.subject.length > 22 ? c.subject.slice(0, 21) + "…" : c.subject;
      stage(l.icon, `${c.short} ${short}`, `${c.subject} — ${l.say}`, c.sha, l.cls);
    }
  }
  // Pre-commit: staged, not committed — a green dashed frame; it turns into a
  // solid commit button once committed.
  if (st?.precommit) {
    arrow();
    const p = st.precommit;
    const a = p.state === "approved" ? " · ✓ approved" : p.state === "rejected" ? " · ✗ rejected" : p.state === "stale" ? " · ↻ approve again" : " · your approval";
    stage("◌", p.broken ? "Pre-commit · precommit.yaml broken" : `Pre-commit · ${p.changes}${p.missing ? ` · ${p.missing} why missing` : ""}${a}`,
      "Staged, not committed yet: the agent's whys, before the commit — the place to comment and to approve the commit", "staged",
      `s-pre${p.state === "waiting" || p.state === "stale" ? " s-pre-waiting" : p.state === "rejected" ? " s-rejected" : ""}`);
  }
  const approval = (s: string) => (s === "approved" ? { icon: "✓", cls: "s-approved", say: "approved" }
    : s === "stale" ? { icon: "↻", cls: "s-stale", say: "approval outdated" }
    : s === "waiting" ? { icon: "⏳", cls: "s-waiting", say: "your approval" }
    : s === "rejected" ? { icon: "✗", cls: "s-rejected", say: "rejected" } : { icon: "·", cls: "s-idle", say: "" });
  const pending = prepushCommits();
  if (commits.length) {
    arrow();
    if (st?.push.local) {
      // No remote: a push can never happen, so no stage waits for one (idea 36).
      stage("·", `Local only · ${pending.length}`, "No remote: nothing to push. The commits not pushed, to review together", "prepush", "s-idle");
    } else {
      const a = approval(pending.length ? st?.push.state ?? "none" : "none");
      stage(a.icon, `Before push · ${pending.length}${a.say ? " · " + a.say : ""}`, "Everything not pushed yet, and the push approval", "prepush", a.cls);
    }
  }
  if (st?.pr?.opened) {
    // On the remote: not an approval any more, the PR itself (idea 39).
    arrow();
    const o = st.pr.opened;
    const what = o.state === "merged" ? "merged" : o.state === "closed" ? "closed" : o.draft ? "open · draft" : "open";
    stage("◆", `PR${o.number ? " #" + o.number : ""} · ${what}`, `The pull request is on the remote — ${o.url}`, "pr", `s-opened s-pr-${o.state}`);
  } else if (st?.pr) {
    arrow();
    const a = approval(st.pr.state);
    stage(a.icon, `PR · draft${a.say ? " · " + a.say : ""}`, "The PR text the agent drafted, and its approval", "pr", a.cls);
  }
  wrap.appendChild(box);
  // "Your turn", in words (takeaway 7).
  const waits = [st?.precommit && st.precommit.state !== "approved" && st.precommit.state !== "rejected" ? "the commit" : "", st?.push.state === "waiting" && pending.length ? "push" : "", st?.pr?.state === "waiting" ? "the PR" : "",
    st?.push.state === "stale" && pending.length ? "push again (new commits since you approved)" : "", st?.pr?.state === "stale" ? "the PR again" : ""].filter(Boolean);
  if (waits.length) wrap.appendChild(el("div", "st-turn", `The agent waits for your approval: ${waits.join(", ")}`));
  const noes = [st?.precommit?.state === "rejected" ? "the commit" : "", st?.pr?.state === "rejected" ? "the PR" : ""].filter(Boolean);
  if (noes.length) wrap.appendChild(el("div", "st-note", `✗ You rejected ${noes.join(" and ")} — the agent reworks it and asks again`));
  const open = (lens?.inputs ?? []).filter((x) => x.status === "open").length;
  if (open) wrap.appendChild(el("div", "st-note", `💬 ${open} comment${open === 1 ? "" : "s"} wait${open === 1 ? "s" : ""} for the agent to read`));
  return wrap;
}

/** The pre-commit stage as a commit-shaped thing, for the commit view. */
function stagedCommit(): ViewCommit {
  return { repo: "", sha: "staged", short: "staged", subject: "Staged, not committed yet", date: "", pushed: false,
    noted: true, missing: lens?.stages.precommit?.missing ?? 0 };
}

/**
 * An approval panel at its stage (takeaway 4): it names exactly what is being
 * approved, says the state in words, and records his approval for the agent.
 * The agent pushes / opens the PR; PatchLens never does.
 */
function approvalEl(kind: "commit" | "push" | "pr", st: { state: string; why: string }, what: HTMLElement, blocked?: string): HTMLElement {
  const box = el("section", `approval a-${st.state}`);
  const head = el("div", "approval-head");
  const words: Record<string, string> = {
    waiting: st.why.startsWith("reworked") ? `The agent waits for your approval — ${st.why}.` : "The agent waits for your approval.",
    approved: `Approved — ${st.why}. The agent may go ahead.`,
    stale: `Approval outdated — ${st.why}. Look again and approve.`,
    rejected: `You rejected it: “${st.why}” — the agent reworks it; approve when it is right.`,
    none: "Nothing to approve yet.",
  };
  head.appendChild(el("b", undefined, { commit: "Commit", push: "Push", pr: "Pull request (draft)" }[kind]));
  head.appendChild(el("span", "approval-state", words[st.state] ?? st.why));
  box.appendChild(head);
  box.appendChild(what);
  if (blocked) {
    box.appendChild(el("p", "warn", blocked));
  } else if (st.state === "waiting" || st.state === "stale" || st.state === "rejected") {
    const drawnFrom = gen;     // the drawing he is looking at; the host refuses if it moved on
    const b = button({ commit: "Approve commit", push: "Approve push", pr: "Approve PR (draft)" }[kind],
      "Records your approval of exactly this; the agent acts on it", () => {
        b.disabled = true;     // one click, one approval
        b.textContent = "Recording…";
        send({ type: "approve", kind, gen: drawnFrom });
      }, "on approve-btn");
    box.appendChild(b);
  }
  // "Reject", with a reason (IDEAS 38): a no the agent's wait wakes on, for
  // the commit and the PR. Open even when approving is blocked or already
  // done — he may say no to what he sees at any point before the agent acts.
  if ((kind === "commit" || kind === "pr") && st.state !== "none" && st.state !== "rejected") box.appendChild(rejectEl(kind));
  return box;
}

/** Which stage's "Reject" box is open, and the reason being typed. */
let rejecting = "";
const reasons = new Map<string, string>();

function rejectEl(kind: "commit" | "pr"): HTMLElement {
  const wrap = el("div", "reject");
  if (rejecting !== kind) {
    wrap.appendChild(button(kind === "commit" ? "Reject commit…" : "Reject PR…", "Say no, with a reason: the agent does not act, reworks it and asks again",
      () => { rejecting = kind; renderMain(); }, "quiet reject-btn"));
    return wrap;
  }
  const ta = el("textarea", "c-input");
  ta.placeholder = kind === "commit" ? "Why not this commit — the agent reads it, reworks and asks again" : "Why not this PR text — the agent reads it, rewrites and asks again";
  ta.value = reasons.get(kind) ?? "";
  ta.addEventListener("input", () => reasons.set(kind, ta.value));
  ta.addEventListener("click", (e) => e.stopPropagation());
  wrap.appendChild(ta);
  const bar = el("div", "bar");
  bar.appendChild(button("Reject with this reason", "Records your no; the agent's wait wakes with your reason", () => {
    const reason = (reasons.get(kind) ?? "").trim();
    if (!reason) { ta.focus(); return; }
    send({ type: "reject", kind, gen, reason });
    reasons.delete(kind);
    rejecting = "";
  }, "on reject-on"));
  bar.appendChild(button("Cancel", "", () => { rejecting = ""; renderMain(); }, "quiet"));
  wrap.appendChild(bar);
  setTimeout(() => ta.focus(), 0);
  return wrap;
}

function renderPr(main: HTMLElement): void {
  const pr = lens?.stages.pr;
  if (!pr) { state.view = "analysis"; save(); renderMain(); return; }
  if (pr.opened) {
    // Opened: say where it is; nothing left to approve here (idea 39).
    const o = pr.opened;
    const box = el("section", `approval a-opened`);
    const head = el("div", "approval-head");
    head.appendChild(el("b", undefined, `Pull request${o.number ? " #" + o.number : ""}`));
    head.appendChild(el("span", "approval-state",
      o.state === "merged" ? "Merged." : o.state === "closed" ? "Closed without merging." : `Open on the remote${o.draft ? ", as a draft" : ""}. Commits pushed to its branch go into it.`));
    box.appendChild(head);
    const a = el("a", "pr-link", o.url);
    a.href = o.url;
    box.appendChild(a);
    if (o.via === "lens") box.appendChild(el("div", "label", "as the agent recorded it (lens/pr.json)"));
    main.appendChild(box);
    if (!pr.title && !pr.html) return;
  }
  const what = el("div", "approval-what");
  what.appendChild(el("div", "label", `Title · base: ${pr.base} · opened as a draft`));
  what.appendChild(el("h2", "commit-subject", pr.title));
  const body = htmlEl("div", "md pr-body", pr.html);
  what.appendChild(body);
  selectionComments(body);
  if (pr.opened) {
    what.insertBefore(el("div", "label", "The text it was opened with (lens/pr.md)"), what.firstChild);
    main.appendChild(what);
  } else main.appendChild(approvalEl("pr", pr, what));
  // His comments on the PR text: on all of it, or on words he selected.
  const talk = el("section", "pr-comments");
  const bar = el("div", "bar");
  bar.appendChild(commentButton(PR_TARGET, "Comment on the PR", "A remark on the whole PR text — or select words in it to comment on them"));
  talk.appendChild(el("div", "label", "Comments on the PR text — select words above to comment on them"));
  talk.appendChild(bar);
  talk.appendChild(commentsEl(PR_TARGET, "pr", "the PR text"));
  main.appendChild(talk);
}

function renderCommitView(main: HTMLElement): void {
  if (!lens) return;
  if (state.view === "prepush") return renderPrepush(main);
  if (state.view === "pr") return renderPr(main);
  const c = state.view === "staged" ? stagedCommit() : lens.commits.find((x) => x.sha === state.view);
  if (!c) { state.view = "analysis"; save(); renderMain(); return; }
  const data = askCommit(c);
  const head = el("section", "extract commit-head");
  head.appendChild(layoutSwitch());
  head.appendChild(el("div", "label", c.sha === "staged"
    ? "Pre-commit · staged, not committed — the whys can still change"
    : `Commit ${c.short} · ${c.date}${c.repo ? " · " + c.repo : ""}${c.pushed ? " · pushed" : ""}`));
  head.appendChild(el("h2", "commit-subject", c.subject));
  if (data?.why) head.appendChild(htmlEl("p", "summary", data.why));
  else head.appendChild(el("p", "muted", c.noted ? "The note has no 'why' for the commit yet." : "No note yet — `patchlens note-commit " + c.short + "` writes one."));
  // A question about the commit as a whole, right under its description
  // (IDEAS 38): answered here, kept in the lens, not lost in a terminal.
  if (c.sha === "staged") {
    const bar = el("div", "bar");
    bar.appendChild(commentButton(COMMIT_TARGET, "Comment on the commit", "A question or a remark about the whole commit, not one change"));
    head.appendChild(bar);
    head.appendChild(commentsEl(COMMIT_TARGET, "precommit", "the whole commit"));
  }
  // The commit message as written: what the author told git, in full.
  if (data?.message.length || data?.trailers.length) {
    const msg = el("details", "commit-message");
    msg.open = state.messageOpen;
    msg.addEventListener("toggle", () => { state.messageOpen = msg.open; save(); });
    msg.appendChild(el("summary", "label", "Commit message"));
    for (const p of data.message) {
      // Lists keep their lines; prose is one paragraph that wraps to the tab.
      msg.appendChild(/^\s*[-*] /m.test(p) ? listEl(p) : htmlEl("p", "", p));
    }
    if (data.trailers.length) msg.appendChild(el("div", "trailers", data.trailers.join(" · ")));
    head.appendChild(msg);
  }
  main.appendChild(head);
  // The commit waits for him: approve exactly what is staged.
  if (c.sha === "staged" && lens.stages.precommit) {
    const what = el("div", "approval-what");
    const d = lens.stages.precommit.drift;
    const broken = lens.stages.precommit.broken;
    // A file that does not parse has no changes to count: "0 staged" would read as "nothing staged".
    what.appendChild(el("div", "label", broken
      ? "The staged changes cannot be shown until precommit.yaml parses"
      : `${lens.stages.precommit.changes} staged changes, with the whys below — any change to what is staged makes the approval stale`));
    main.appendChild(approvalEl("commit", lens.stages.precommit, what,
      broken ? `The agent's precommit.yaml does not parse — ${broken}. Ask the agent to fix the file (patchlens check names the line); then approve.`
      : d ? `What is staged is not what the agent described — ${d}. Ask the agent to run patchlens precommit again; then approve.` : undefined));
  }
  if (!data) { main.appendChild(el("p", "pending", "Reading the commit…")); return; }
  if (state.layout === "logic") { main.appendChild(flowEl(data.changes, false, `flow:${c.sha}`)); return; }
  // One group per file, in the commit's order.
  const files = new Map<string, ViewChange[]>();
  for (const ch of data.changes) { if (!files.has(ch.file)) files.set(ch.file, []); files.get(ch.file)!.push(ch); }
  for (const [file, changes] of files) {
    const d = el("details", "group depth-0");
    d.open = true;
    d.style.setProperty("--hue", String(KIND_HUES[kindIndex(changes.every((x) => x.kind === changes[0].kind) ? changes[0].kind : "changed")]));
    const s = el("summary");
    s.appendChild(el("span", "g-title", file));
    s.appendChild(el("span", "count", `+${changes.reduce((n, x) => n + x.added, 0)} −${changes.reduce((n, x) => n + x.removed, 0)}`));
    const shared = sharedWhy(changes);
    if (shared) s.appendChild(htmlEl("span", "g-summary g-why", shared));
    d.appendChild(s);
    const body = el("div", "group-body");
    const grid = el("div", "grid");
    changes.forEach((ch) => grid.appendChild(changeEl(ch, false, shared)));
    body.appendChild(grid);
    d.appendChild(body);
    main.appendChild(d);
  }
}

/** "- a\n- b" (already HTML-escaped) as a list. */
function listEl(p: string): HTMLElement {
  const ul = el("ul");
  for (const l of p.split("\n")) {
    const item = l.replace(/^\s*[-*] /, "");
    if (!item.trim()) continue;
    if (/^\s*[-*] /.test(l) || !ul.lastElementChild) ul.appendChild(htmlEl("li", "", item));
    else ul.lastElementChild.innerHTML += " " + item.trim();   // a wrapped continuation line
  }
  return ul;
}

function renderPrepush(main: HTMLElement): void {
  if (!lens) return;
  const list = prepushCommits();
  const head = el("section", "extract commit-head");
  head.appendChild(layoutSwitch());
  const local = !!lens.stages.push?.local;
  head.appendChild(el("div", "label", local ? "Local only" : "Before push"));
  head.appendChild(el("h2", "commit-subject", `${list.length} commit${list.length === 1 ? "" : "s"} not pushed`));
  if (local) head.appendChild(el("p", undefined, "This repository has no remote, so there is nothing to push and no push to approve."));
  const owed = list.filter((c) => !c.noted || c.missing);
  if (owed.length) {
    head.appendChild(el("p", "warn", `Whys owed: ${owed.map((c) => `${c.short}${c.noted ? ` (${c.missing})` : " (no note)"}`).join(", ")}`));
  }
  main.appendChild(head);
  if (list.length && lens.stages.push && !local) {
    const what = el("div", "approval-what");
    what.appendChild(el("div", "label", lens.stages.push.target));
    const ul = el("ul", "approval-commits");
    lens.stages.push.commits.forEach((c) => ul.appendChild(el("li", undefined, c)));
    what.appendChild(ul);
    main.appendChild(approvalEl("push", lens.stages.push, what));
  }
  const loaded = list.map((c) => askCommit(c));
  if (loaded.some((x) => !x)) { main.appendChild(el("p", "pending", `Reading ${loaded.filter((x) => !x).length} commits…`)); return; }
  if (state.layout === "logic") { main.appendChild(flowEl((loaded as CommitView[]).flatMap((d) => d.changes), true, "flow:prepush")); return; }
  // Under the analysis tile each change carries out; the rest by file.
  const byTile = new Map<string, ViewChange[]>();
  for (const data of loaded as CommitView[]) {
    for (const ch of data.changes) {
      const k = ch.tile ?? "";
      if (!byTile.has(k)) byTile.set(k, []);
      byTile.get(k)!.push(ch);
    }
  }
  const order = [...byTile.keys()].sort((a, b) => (a === "" ? 1 : 0) - (b === "" ? 1 : 0));
  for (const k of order) {
    const changes = byTile.get(k)!;
    const t = k ? lens.touched.find((x) => x.id === k) : undefined;
    const d = el("details", "group depth-0");
    d.open = true;
    d.style.setProperty("--hue", String(t ? HUES[t.group % HUES.length] : 0));
    const s = el("summary");
    s.appendChild(el("span", "g-title", k ? `Carries out: ${changes[0].tileTitle ?? k}` : "Not linked to an analysis tile"));
    s.appendChild(el("span", "count", String(changes.length)));
    if (k) {
      const back = button("show in analysis", "The analysis tile this carries out", () => { state.view = "analysis"; save(); indexTouched(); render(); goTo(k); }, "chip link");
      s.appendChild(back);
    }
    const shared = sharedWhy(changes);
    if (shared) s.appendChild(htmlEl("span", "g-summary g-why", shared));
    d.appendChild(s);
    const body = el("div", "group-body");
    const grid = el("div", "grid");
    changes.forEach((ch) => grid.appendChild(changeEl(ch, true, shared)));
    body.appendChild(grid);
    d.appendChild(body);
    main.appendChild(d);
  }
}

// ─────────────────────── the logical layout (IDEAS 22) ───────────────────────
//
// His direction (2026-12-12): a switch in the view's header, by file or
// logical; the logical one in columns by dependency, with arrows. The
// relations are the agent's `uses` and the analysis tiles' links (src/flow.ts).

function layoutSwitch(): HTMLElement {
  const box = el("div", "layout-switch");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Layout of the changes");
  const opt = (v: "files" | "logic", label: string, title: string) => {
    const b = button(label, title, () => { state.layout = v; save(); renderMain(); }, `seg${state.layout === v ? " on" : ""}`);
    b.setAttribute("aria-pressed", String(state.layout === v));
    box.appendChild(b);
  };
  opt("files", "A–Z · by file", "Changes grouped by file, files in alphabetical order");
  opt("logic", "Logical · arrows", "Changes in columns by dependency: what the others use on the left, arrows to what each change uses");
  if (state.layout !== "logic") return box;
  const wrap = el("div", "layout-tools");
  wrap.appendChild(box);
  wrap.appendChild(slider("Spacing", "Space between the columns and the cards, room for the arrows", "flowGap", 40, 480));
  return wrap;
}

/** The analysis tiles' links, by tile id. */
function tileLinks(): Map<string, { to: string; label?: string }[]> {
  const m = new Map<string, { to: string; label?: string }[]>();
  const walkTile = (t: ViewTile) => { if (t.id && t.links.length) m.set(t.id, t.links); t.tiles.forEach(walkTile); };
  const walkGroup = (g: ViewGroup) => { g.tiles.forEach(walkTile); g.groups.forEach(walkGroup); };
  lens?.groups.forEach(walkGroup);
  return m;
}

function flowEl(changes: ViewChange[], withCommit: boolean, key: string): HTMLElement {
  const wrap = el("div", "flow");
  const flow = flowLayout(changes.map((c) => ({ id: c.id, sha: c.sha, path: c.path, symbol: c.symbol, uses: c.uses, tile: c.tile })), tileLinks());
  const byId = new Map(changes.map((c) => [c.id, c]));
  if (!flow.edges.length) {
    wrap.appendChild(el("p", "muted flow-empty",
      "No relations between these changes yet: the agent writes them as 'uses' on each change (the pre-commit file and the commit notes), or they come from the analysis tiles' links. Shown without arrows."));
  } else {
    wrap.appendChild(el("p", "label flow-hint", "Left: what the other changes use · an arrow points from a change to what it uses · hover a change to see its arrows"));
  }
  if (flow.unresolved.length) wrap.appendChild(el("p", "warn", `'uses' that name no change here: ${flow.unresolved.join("; ")}`));
  if (flow.columns.length) {
    const cols = el("div", "flow-cols");
    for (const col of flow.columns) {
      const c = el("div", "flow-col");
      for (const id of col) c.appendChild(changeEl(byId.get(id)!, withCommit));
      cols.appendChild(c);
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("flow-arrows");
    cols.appendChild(svg);
    if (flow.edges.length) wrap.appendChild(layoutBar(key, () => spreadOut(cols, key, ".tile.change", flow.columns, flow.edges)));
    wrap.appendChild(cols);
    const draw = () => drawArrows(cols, svg, flow.edges);
    requestAnimationFrame(() => { applyLayout(cols, key, ".tile.change"); draw(); });
    draggable(cols, key, ".tile.change", draw);
    // Tiles open and close, the tab is resized, the spacing slider moves: the arrows follow.
    followRedraws(cols, draw);
    cols.addEventListener("mouseover", (e) => highlight(svg, (e.target as HTMLElement).closest<HTMLElement>(".tile.change")?.dataset.id));
    cols.addEventListener("mouseleave", () => highlight(svg, undefined));
  }
  if (flow.loose.length) {
    const d = el("details", "group depth-0 flow-loose");
    d.open = true;
    const s = el("summary");
    s.appendChild(el("span", "g-title", flow.edges.length ? "Not related to the other changes" : "Changes"));
    s.appendChild(el("span", "count", String(flow.loose.length)));
    d.appendChild(s);
    const grid = el("div", "grid");
    for (const id of flow.loose) grid.appendChild(changeEl(byId.get(id)!, withCommit));
    d.appendChild(grid);
    wrap.appendChild(d);
  }
  return wrap;
}

/** Arrows from each edge's `from` card (its left side) to its `to` card (its
 *  right side). `headAtStart`: the tip sits at `from` instead — the lineage
 *  draws downstream → upstream that way, so the arrow reads upstream → downstream. */
/**
 * Arrows follow their cards: a resize of the columns, a slider, a tab resize.
 * Each drawing's observer and listener are dropped on the next redraw — kept,
 * they piled up with every reload and held every old page in memory (third
 * audit, U3).
 */
const redrawStops: (() => void)[] = [];
function followRedraws(cols: HTMLElement, draw: () => void): void {
  const ro = new ResizeObserver(draw);
  ro.observe(cols);
  const again = () => requestAnimationFrame(draw);
  window.addEventListener("flow-redraw", again);
  redrawStops.push(() => { ro.disconnect(); window.removeEventListener("flow-redraw", again); });
}
function stopRedraws(): void {
  while (redrawStops.length) redrawStops.pop()!();
}

function drawArrows(cols: HTMLElement, svg: SVGSVGElement, edges: FlowEdge[], cards = ".tile.change", headAtStart = false): void {
  if (!cols.isConnected) return;
  const NS = "http://www.w3.org/2000/svg";
  const base = cols.getBoundingClientRect();
  svg.setAttribute("width", String(cols.scrollWidth));
  svg.setAttribute("height", String(cols.scrollHeight));
  svg.replaceChildren();
  const defs = document.createElementNS(NS, "defs");
  const marker = document.createElementNS(NS, "marker");
  marker.setAttribute("id", "flow-head");
  marker.setAttribute("viewBox", "0 0 10 10");
  marker.setAttribute("refX", "9"); marker.setAttribute("refY", "5");
  marker.setAttribute("markerWidth", "8"); marker.setAttribute("markerHeight", "8");
  marker.setAttribute("orient", "auto-start-reverse");
  const tip = document.createElementNS(NS, "path");
  tip.setAttribute("d", "M0,0 L10,5 L0,10 z");
  tip.setAttribute("class", "flow-tip");
  marker.appendChild(tip);
  defs.appendChild(marker);
  svg.appendChild(defs);
  const tiles = new Map(Array.from(cols.querySelectorAll<HTMLElement>(cards)).map((t) => [t.dataset.id ?? "", t.getBoundingClientRect()]));
  // Which sides an arrow leaves and enters by, from where the two cards
  // stand — not always left and right: a card dragged past another turned
  // its arrows into loops (his screenshot, 2026-12-17).
  type Side = "L" | "R" | "T" | "B";
  const sideOf = new Map<string, [Side, Side]>();
  const k = (e: FlowEdge) => `${e.from}\u0000${e.to}`;
  for (const e of edges) {
    const a = tiles.get(e.from), b = tiles.get(e.to);
    if (!a || !b) continue;
    const pair: [Side, Side] = b.left >= a.right + 12 ? ["R", "L"]
      : b.right <= a.left - 12 ? ["L", "R"]
      : b.top >= a.bottom ? ["B", "T"]
      : b.bottom <= a.top ? ["T", "B"]
      : (b.left + b.right) / 2 < (a.left + a.right) / 2 ? ["L", "R"] : ["R", "L"];
    sideOf.set(k(e), pair);
  }
  // Each side's arrows spread along it, ordered by where their other end is,
  // so they do not cross at the card (his earlier screenshot).
  const at = new Map<string, { x: number; y: number }>();
  const bySide = new Map<string, { e: FlowEdge; end: 0 | 1 }[]>();
  for (const e of edges) {
    const pair = sideOf.get(k(e));
    if (!pair) continue;
    ([0, 1] as const).forEach((end) => {
      const id = end ? e.to : e.from;
      const key = `${id}\u0000${pair[end]}`;
      bySide.set(key, [...(bySide.get(key) ?? []), { e, end }]);
    });
  }
  const mid = (r: DOMRect) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  for (const [key, list] of bySide) {
    const [id, side] = key.split("\u0000") as [string, Side];
    const r = tiles.get(id)!;
    const vertical = side === "L" || side === "R";
    list.sort((p, q) => {
      const op = mid(tiles.get(p.end ? p.e.from : p.e.to)!), oq = mid(tiles.get(q.end ? q.e.from : q.e.to)!);
      return vertical ? op.y - oq.y : op.x - oq.x;
    });
    const len = vertical ? r.height : r.width;
    const pad = Math.min(18, len / 2), span = Math.max(0, Math.min(len - 2 * pad, 26 * (list.length - 1)));
    list.forEach((p, i) => {
      const off = pad + (list.length > 1 ? (span * i) / (list.length - 1) : 0);
      const x = side === "L" ? r.left : side === "R" ? r.right : r.left + off;
      const y = side === "T" ? r.top : side === "B" ? r.bottom : r.top + off;
      at.set(`${k(p.e)}\u0000${p.end}`, { x: x - base.left + cols.scrollLeft, y: y - base.top });
    });
  }
  const dir: Record<Side, [number, number]> = { L: [-1, 0], R: [1, 0], T: [0, -1], B: [0, 1] };
  for (const e of edges) {
    const pair = sideOf.get(k(e));
    const p1 = at.get(`${k(e)}\u00000`), p2 = at.get(`${k(e)}\u00001`);
    if (!pair || !p1 || !p2) continue;
    const bend = Math.max(30, Math.hypot(p1.x - p2.x, p1.y - p2.y) / 2.5);
    const [d1, d2] = [dir[pair[0]], dir[pair[1]]];
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "flow-edge");
    g.dataset.from = e.from; g.dataset.to = e.to;
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", `M${p1.x},${p1.y} C${p1.x + d1[0] * bend},${p1.y + d1[1] * bend} ${p2.x + d2[0] * bend},${p2.y + d2[1] * bend} ${p2.x},${p2.y}`);
    p.setAttribute(headAtStart ? "marker-start" : "marker-end", "url(#flow-head)");
    g.appendChild(p);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", String((p1.x + p2.x) / 2));
    t.setAttribute("y", String((p1.y + p2.y) / 2 - 4));
    t.setAttribute("text-anchor", "middle");
    t.textContent = e.label;
    g.appendChild(t);
    svg.appendChild(g);
  }
}

/**
 * The dbt models the lens names, as dbt docs draw lineage (IDEAS 23): upstream
 * on the left, an arrow to each model built from it. Arrows come from ref() in
 * those models and from the agent's links between them — nothing beyond the
 * lens. A click on a model goes to its tile.
 */
function lineageEl(l: Lineage): HTMLElement {
  const d = el("details", "group depth-0 lineage");
  d.open = state.groups.__lineage ?? true;
  d.addEventListener("toggle", () => { state.groups.__lineage = d.open; save(); if (d.open) window.dispatchEvent(new Event("flow-redraw")); });
  const s = el("summary");
  s.appendChild(el("span", "g-title", "dbt lineage"));
  s.appendChild(el("span", "count", String(l.nodes.length)));
  s.appendChild(el("span", "g-summary", "Upstream on the left. Arrows: ref() in the models on this lens, and the agent's links. A model opens its tile."));
  d.appendChild(s);
  const body = el("div", "group-body");
  const tools = el("div", "layout-tools");
  tools.appendChild(slider("Spacing", "Space between the columns, room for the arrows", "lineGap", 30, 400));
  body.appendChild(tools);
  const byModel = new Map(l.nodes.map((n) => [n.model, n]));
  const node = (model: string) => {
    const n = byModel.get(model)!;
    const b = el("div", `lnode${state.selected === n.tile ? " sel" : ""}`);
    b.dataset.id = model;
    b.style.setProperty("--hue", String(HUES[n.group % HUES.length]));
    b.tabIndex = 0;
    b.title = `Go to the tile: ${n.title}`;
    b.appendChild(el("div", "lnode-title", n.title));
    if (n.title !== model) b.appendChild(el("div", "where", model));
    const go = () => goTo(n.tile);
    b.addEventListener("click", go);
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    return b;
  };
  const cols = el("div", "flow-cols lineage-cols");
  for (const col of l.columns) {
    const c = el("div", "flow-col lineage-col");
    col.forEach((m) => c.appendChild(node(m)));
    cols.appendChild(c);
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("flow-arrows");
  cols.appendChild(svg);
  body.appendChild(cols);
  // Drawn downstream → upstream with the tip at the start: the arrow reads left to right.
  const edges = l.edges.map((e) => ({ from: e.to, to: e.from, label: e.via === "ref" ? "" : e.label }));
  const draw = () => { if (d.open) drawArrows(cols, svg, edges, ".lnode", true); };
  body.insertBefore(layoutBar("lineage", () => spreadOut(cols, "lineage", ".lnode", l.columns, edges)), cols);
  requestAnimationFrame(() => { applyLayout(cols, "lineage", ".lnode"); draw(); });
  draggable(cols, "lineage", ".lnode", draw);
  followRedraws(cols, draw);
  cols.addEventListener("mouseover", (e) => highlight(svg, (e.target as HTMLElement).closest<HTMLElement>(".lnode")?.dataset.id));
  cols.addEventListener("mouseleave", () => highlight(svg, undefined));
  if (l.loose.length) {
    const p = el("p", "muted lineage-loose", "Not connected to the others on this lens: ");
    l.loose.forEach((m, i) => { if (i) p.append(", "); p.appendChild(node(m)); });
    body.appendChild(p);
  }
  d.appendChild(body);
  return d;
}

// ─────────────────────────────── diagram layout ───────────────────────────────
//
// Every diagram keeps where he put its cards (idea 41): each card's offset
// from its automatic place, per diagram key, saved beside the lens
// (lens/layout.json) — so it is the same after reopening the lens or
// restarting VS Code. "Reset" drops it; "Spread out" computes one that
// untangles the arrows, and saves it like a manual one.

type Offset = { x: number; y: number };
const layoutOf = (key: string): Record<string, Offset> => lens?.layouts?.[key] ?? {};

function saveLayout(key: string, nodes: Record<string, Offset> | null): void {
  if (!lens) return;
  lens.layouts ??= {};
  if (nodes && Object.keys(nodes).length) lens.layouts[key] = nodes; else delete lens.layouts[key];
  send({ type: "layout", key, nodes: nodes && Object.keys(nodes).length ? nodes : null });
}

/** Cards moved by their offsets; the diagram grows to hold them. */
function applyLayout(cols: HTMLElement, key: string, nodeSel: string): void {
  const offs = layoutOf(key);
  const c = cols.getBoundingClientRect();
  const nodes = Array.from(cols.querySelectorAll<HTMLElement>(nodeSel));
  nodes.forEach((n) => { n.style.transform = ""; });
  // Measured at their automatic places first: a saved offset never puts a
  // card past the left or top edge, where it would be cut off.
  const autos = nodes.map((n) => n.getBoundingClientRect());
  nodes.forEach((n, i) => {
    const o = offs[n.dataset.id ?? ""];
    const x = o ? Math.max(4 - (autos[i].left - c.left + cols.scrollLeft), o.x) : 0;
    const y = o ? Math.max(4 - (autos[i].top - c.top), o.y) : 0;
    n.style.transform = o ? `translate(${x}px, ${y}px)` : "";
    n.classList.toggle("moved", !!o);
  });
  fitLayout(cols, nodeSel);
}

function fitLayout(cols: HTMLElement, nodeSel: string): void {
  cols.style.minHeight = "";
  const top = cols.getBoundingClientRect().top;
  let bottom = 0;
  cols.querySelectorAll<HTMLElement>(nodeSel).forEach((n) => { bottom = Math.max(bottom, n.getBoundingClientRect().bottom - top); });
  if (bottom > cols.clientHeight) cols.style.minHeight = `${Math.ceil(bottom) + 16}px`;
}

/** Drag a card by any part that is not a control; a click stays a click. */
function draggable(cols: HTMLElement, key: string, nodeSel: string, draw: () => void): void {
  let drag: { n: HTMLElement; id: string; sx: number; sy: number; ox: number; oy: number; minX: number; minY: number; moved: boolean } | undefined;
  cols.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("button, a, input, textarea, select, summary, .code, .c-input")) return;
    const n = t.closest<HTMLElement>(nodeSel);
    if (!n || !cols.contains(n) || !n.dataset.id) return;
    const o = layoutOf(key)[n.dataset.id] ?? { x: 0, y: 0 };
    // Not past the diagram's left or top edge: there it would be cut off,
    // and nothing scrolls that way.
    const r = n.getBoundingClientRect(), c = cols.getBoundingClientRect();
    const autoX = r.left - c.left + cols.scrollLeft - o.x, autoY = r.top - c.top - o.y;
    drag = { n, id: n.dataset.id, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, minX: 4 - autoX, minY: 4 - autoY, moved: false };
  });
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) {
      // From here it is a drag, not a text selection.
      document.body.classList.add("drag-layout");
      window.getSelection()?.removeAllRanges();
    }
    drag.moved = true;
    e.preventDefault();
    drag.n.classList.add("dragging");
    drag.n.style.transform = `translate(${Math.max(drag.minX, drag.ox + dx)}px, ${Math.max(drag.minY, drag.oy + dy)}px)`;
    draw();
  };
  const up = (e: PointerEvent) => {
    if (!drag) return;
    const d = drag;
    drag = undefined;
    if (!d.moved) return;
    document.body.classList.remove("drag-layout");
    window.getSelection()?.removeAllRanges();
    d.n.classList.remove("dragging");
    const nodes = { ...layoutOf(key), [d.id]: { x: Math.round(Math.max(d.minX, d.ox + e.clientX - d.sx)), y: Math.round(Math.max(d.minY, d.oy + e.clientY - d.sy)) } };
    saveLayout(key, nodes);
    d.n.classList.add("moved");
    fitLayout(cols, nodeSel);
    draw();
    // The click that ends a drag must not open the card it was dropped on.
    const stop = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  redrawStops.push(() => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); });
}

/**
 * "Spread out": from the automatic places, order each column so a card sits
 * near the cards it is joined to (fewer crossings), give each gap between
 * columns room for the arrows that cross it, and keep cards from overlapping.
 * The result is saved as offsets, like a manual layout.
 */
function spreadOut(cols: HTMLElement, key: string, nodeSel: string, columns: string[][], edges: { from: string; to: string }[]): void {
  const els = new Map(Array.from(cols.querySelectorAll<HTMLElement>(nodeSel)).map((n) => [n.dataset.id ?? "", n]));
  els.forEach((n) => { n.style.transform = ""; });
  const base = cols.getBoundingClientRect();
  const auto = new Map<string, { x: number; y: number; w: number; h: number }>();
  els.forEach((n, id) => { const r = n.getBoundingClientRect(); auto.set(id, { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height }); });
  const cols2 = columns.map((c) => c.filter((id) => auto.has(id)));
  const colOf = new Map<string, number>();
  cols2.forEach((c, i) => c.forEach((id) => colOf.set(id, i)));
  const near = new Map<string, string[]>();
  for (const e of edges) {
    if (!colOf.has(e.from) || !colOf.has(e.to)) continue;
    near.set(e.from, [...(near.get(e.from) ?? []), e.to]);
    near.set(e.to, [...(near.get(e.to) ?? []), e.from]);
  }
  // x: each gap grows with the arrows that pass through it.
  const width = (i: number) => Math.max(0, ...cols2[i].map((id) => auto.get(id)!.w));
  const crossing = (i: number) => edges.filter((e) => {
    const a = colOf.get(e.from), b = colOf.get(e.to);
    return a !== undefined && b !== undefined && Math.min(a, b) <= i && Math.max(a, b) > i;
  }).length;
  const x0 = Math.min(...[...auto.values()].map((a) => a.x));
  const left = (i: number) => Math.min(...cols2[i].map((id) => auto.get(id)!.x));
  // Never narrower than now: spreading out only ever adds room.
  const gapNow = (i: number) => (cols2[i].length && cols2[i - 1].length ? left(i) - left(i - 1) - width(i - 1) : 120);
  const xs: number[] = [];
  cols2.forEach((_, i) => { xs[i] = i === 0 ? x0 : xs[i - 1] + width(i - 1) + Math.max(gapNow(i), 90 + 22 * crossing(i - 1)); });
  // y: a few sweeps towards the middle of each card's neighbours, then no overlaps.
  const y = new Map([...auto].map(([id, a]) => [id, a.y]));
  const centre = (id: string) => y.get(id)! + auto.get(id)!.h / 2;
  const top0 = Math.min(...[...auto.values()].map((a) => a.y));
  const GAP = 28;
  for (let sweep = 0; sweep < 8; sweep++) {
    const order = sweep % 2 ? [...cols2.keys()].reverse() : [...cols2.keys()];
    for (const i of order) {
      const want = cols2[i].map((id) => {
        const n = near.get(id) ?? [];
        return { id, c: n.length ? n.reduce((s, m) => s + centre(m), 0) / n.length : centre(id) };
      }).sort((a, b) => a.c - b.c);
      cols2[i] = want.map((w) => w.id);
      let floor = top0;
      for (const w of want) {
        const h = auto.get(w.id)!.h;
        const at = Math.max(floor, w.c - h / 2);
        y.set(w.id, at);
        floor = at + h + GAP;
      }
    }
  }
  // A long arrow (over a column) must not run through the cards of the
  // columns it crosses: those cards go below it, and their column restacks.
  for (const e of edges) {
    const ca = colOf.get(e.from), cb = colOf.get(e.to);
    if (ca === undefined || cb === undefined || Math.abs(ca - cb) < 2) continue;
    const line = Math.max(centre(e.from), centre(e.to));
    for (let i = Math.min(ca, cb) + 1; i < Math.max(ca, cb); i++) {
      let floor = -Infinity;
      for (const id of cols2[i]) {
        const top = y.get(id)!, h = auto.get(id)!.h;
        if (top < line + 36 && top + h > Math.min(centre(e.from), centre(e.to)) - 36) y.set(id, Math.max(line + 36, floor));
        floor = y.get(id)! + h + GAP;
      }
    }
  }
  // No empty band on top: the highest card starts where the diagram did.
  const lift = Math.min(...[...y.values()]) - top0;
  if (lift > 0) for (const [id, v] of y) y.set(id, v - lift);
  const nodes: Record<string, Offset> = {};
  cols2.forEach((c, i) => c.forEach((id) => {
    const a = auto.get(id)!;
    const o = { x: Math.round(xs[i] - a.x), y: Math.round(y.get(id)! - a.y) };
    if (o.x || o.y) nodes[id] = o;
  }));
  saveLayout(key, nodes);
}

/** The two buttons every diagram has. */
function layoutBar(key: string, spread: () => void): HTMLElement {
  const bar = el("div", "bar layout-bar");
  bar.appendChild(button("Spread out", "Rearrange the cards so the arrows cross less and nothing overlaps — kept, like a layout you dragged", () => { spread(); renderMain(); }, "quiet"));
  const reset = button("Reset layout", "Back to the automatic layout", () => { saveLayout(key, null); renderMain(); }, "quiet");
  if (!Object.keys(layoutOf(key)).length) reset.disabled = true;
  bar.appendChild(reset);
  bar.appendChild(el("span", "muted layout-hint", "drag a card to move it — it stays where you leave it"));
  return bar;
}

function highlight(svg: SVGSVGElement, id: string | undefined): void {
  svg.classList.toggle("focus", !!id);
  svg.querySelectorAll<SVGGElement>(".flow-edge").forEach((g) => g.classList.toggle("hl", !!id && (g.dataset.from === id || g.dataset.to === id)));
}

/**
 * The why that several changes of a group share, said once under the group's
 * header instead of on every tile (his ask: repeated text weighs the screen
 * down). The most frequent non-empty why, when at least two share it.
 */
function sharedWhy(changes: ViewChange[]): string | undefined {
  const count = new Map<string, number>();
  for (const c of changes) if (c.why) count.set(c.why, (count.get(c.why) ?? 0) + 1);
  let best: string | undefined, n = 1;
  for (const [why, k] of count) if (k > n) { best = why; n = k; }
  return best;
}

function changeEl(ch: ViewChange, withCommit: boolean, shared?: string): HTMLElement {
  const box = el("article", `tile change kind-${ch.kind}${state.selected === ch.id ? " sel" : ""}`);
  box.dataset.id = ch.id;
  box.style.setProperty("--hue", String(KIND_HUES[kindIndex(ch.kind)]));
  box.style.setProperty("--d", "1");
  box.dataset.text = [ch.file, ch.symbol ?? "", stripTags(ch.why)].join(" ").toLowerCase();
  const top = el("div", "tile-top");
  top.appendChild(el("span", "kind", KIND_SIGN[ch.kind]));
  top.appendChild(el("h3", undefined, ch.symbol ?? ch.path.split("/").pop()!));
  top.appendChild(el("span", `status ${ch.kind}`, `+${ch.added} −${ch.removed}`));
  box.appendChild(top);
  box.appendChild(el("div", "where", `${ch.file}${ch.symbol ? " › " + ch.symbol : ""}`));
  // The group's shared why is said under its header; a tile shows only its own.
  if (ch.why && ch.why !== shared) box.appendChild(htmlEl("p", "summary", ch.why));
  else if (!ch.why) box.appendChild(el("p", "summary muted", "No why yet."));
  const chips = el("div", "chips");
  if (withCommit) chips.appendChild(el("span", "chip code", ch.short));
  if (ch.tile) {
    chips.appendChild(button(`carries out → ${ch.tileTitle}`, "Show the analysis tile", () => {
      state.view = "analysis"; save(); indexTouched(); render(); goTo(ch.tile!);
    }, "chip link"));
  }
  if (chips.childNodes.length) box.appendChild(chips);
  const bar = el("div", "bar");
  const shown = state.drawer === ch.id;
  bar.appendChild(button(shown ? "Diff ▾" : "Diff", "The lines this change added and removed, in the panel below",
    () => { openDrawer(shown ? "" : ch.id); select(ch.id); }, shown ? "on" : ""));
  if (ch.kind !== "removed") {
    bar.appendChild(button("Open in editor ↗", "The file as it is now, at this symbol",
      () => send({ type: "openAt", path: ch.file, line: ch.lines ? ch.lines.start - 1 : undefined, end: ch.lines ? ch.lines.end - 1 : undefined, symbol: ch.symbol,
        ...(ch.symbol ? {} : { sha: ch.sha, repo: ch.repo, rel: ch.path }) })));
  }
  bar.appendChild(button("Where ⌖", "Show where this change lives in the project tree", () => select(ch.id, true), "quiet"));
  if (ch.sha === "staged") bar.appendChild(commentButton(ch.id));
  box.appendChild(bar);
  if (ch.sha === "staged") box.appendChild(commentsEl(ch.id, "precommit", `${ch.file}${ch.symbol ? " › " + ch.symbol : ""}`));
  return box;
}

// ─────────────────────────────── comments ───────────────────────────────
//
// His comments to the agent, where a change can still change: on proposed
// tiles (the plan) and on pre-commit changes. A commit is history — no
// comments there (his point, 2026-12-10). The agent reads them with
// `patchlens inputs` and answers; the answer shows under the comment.

/** When Resolve came (0.2.0): a comment done before it was settled by the agent's word alone. */
const RESOLVE_SINCE = "2026-12-16T10:50:00.000Z";

/** Text being typed, by target, so a redraw does not lose it. */
const drafts = new Map<string, string>();
let commenting = "";

function commentsEl(target: string, phase: "plan" | "precommit" | "pr", where: string): HTMLElement {
  const box = el("div", "comments");
  const all = (lens?.inputs ?? []).filter((i) => i.target === target);
  const one = (x: (typeof all)[number]) => threadEl(x);
  // A comment is tied to the code (a function), not to one commit: a done one
  // came back on every later change of that function (his screenshot,
  // 2026-12-14). Open and seen ones stay; a done one stays open while the
  // agent's answer is new — done after the task's last commit, so he reads it
  // in the round it belongs to — and is history, behind a toggle, after that.
  // Only his Resolve settles a talk (fourth audit, C2): a comment the agent
  // marked done stays in view until he resolves it. One done before Resolve
  // existed (PatchLens 0.1.x) counts as settled.
  const last = Math.max(0, ...(lens?.commits ?? []).map((c) => Date.parse(c.time ?? "") || 0));
  const settled = (x: (typeof all)[number]) => !!x.resolved || (x.status === "done" && !!x.doneAt && x.doneAt < RESOLVE_SINCE);
  const fresh = (x: (typeof all)[number]) => !settled(x) || (!!x.doneAt && Date.parse(x.doneAt) > last);
  all.filter(fresh).forEach((x) => box.appendChild(one(x)));
  const done = all.filter((x) => !fresh(x));
  if (done.length) {
    const key = `c:${target}`;
    const d = el("details", "c-history");
    d.open = state.groups[key] ?? false;
    d.addEventListener("toggle", () => { state.groups[key] = d.open; save(); });
    d.addEventListener("click", (e) => e.stopPropagation());
    d.appendChild(el("summary", undefined, `✓ ${done.length} earlier comment${done.length === 1 ? "" : "s"}, settled`));
    done.forEach((x) => d.appendChild(one(x)));
    box.appendChild(d);
  }
  if (commenting === target) {
    // A comment on a selection carries the words he selected (the PR text).
    const quote = target === PR_TARGET ? quoting : "";
    if (quote) box.appendChild(el("blockquote", "c-quote", quote));
    // A draft per quote: a comment on the whole PR and one on a selection never share text.
    const dkey = quote ? `${target}\u0000${quote}` : target;
    const ta = el("textarea", "c-input");
    ta.placeholder = quote ? "A comment on the selected text — the agent reads it before its next step"
      : "A comment for the agent about this — it reads it before its next step";
    ta.value = drafts.get(dkey) ?? "";
    ta.addEventListener("input", () => drafts.set(dkey, ta.value));
    ta.addEventListener("click", (e) => e.stopPropagation());
    box.appendChild(ta);
    const bar = el("div", "bar");
    bar.appendChild(button("Send to the agent", "Adds it to the lens; the agent reads open comments with patchlens inputs", () => {
      const text = (drafts.get(dkey) ?? "").trim();
      if (!text) return;
      send({ type: "comment", phase, target, where, text, ...(quote ? { quote } : {}) });
      drafts.delete(dkey);
      commenting = "";
      quoting = "";
    }, "on"));
    bar.appendChild(button("Cancel", "", () => { commenting = ""; quoting = ""; renderMain(); }, "quiet"));
    box.appendChild(bar);
    setTimeout(() => ta.focus(), 0);
  }
  return box;
}

/** The comment target of the PR draft, and the text he selected in it. */
const PR_TARGET = "pr";
let quoting = "";

/**
 * Select words of the PR text — a phrase, a few lines — and an "Add comment"
 * button appears at the end of the selection, as on GitHub (IDEAS 38). It
 * opens the comment box under the PR with the selection quoted.
 */
let selPop: HTMLButtonElement | undefined;

/** The one "Add comment" button, made once: renders come and go, it stays. */
function selectionPop(): HTMLButtonElement {
  if (selPop) return selPop;
  const pop = el("button", "btn on sel-comment", "Add comment");
  pop.title = "Comment on the selected text — the agent reads it with the words you selected";
  pop.style.display = "none";
  document.body.appendChild(pop);
  pop.addEventListener("mousedown", (e) => e.preventDefault());     // keep the selection
  pop.addEventListener("click", (e) => {
    e.stopPropagation();
    const text = (window.getSelection()?.toString() ?? "").trim();
    pop.style.display = "none";
    if (!text) return;
    quoting = text;
    commenting = PR_TARGET;
    renderMain();
  });
  document.addEventListener("mousedown", (e) => { if (e.target !== pop) pop.style.display = "none"; });
  return (selPop = pop);
}

function selectionComments(body: HTMLElement): void {
  const pop = selectionPop();
  pop.style.display = "none";
  body.addEventListener("mouseup", () => setTimeout(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode) || !sel.toString().trim()) {
      pop.style.display = "none";
      return;
    }
    // At the end of the selection: where the mouse let go, as he reads it.
    const end = sel.getRangeAt(0).cloneRange();
    end.collapse(false);
    const r = end.getClientRects()[0] ?? sel.getRangeAt(0).getBoundingClientRect();
    pop.style.left = `${Math.min(r.right + window.scrollX + 4, window.scrollX + document.documentElement.clientWidth - 120)}px`;
    pop.style.top = `${r.bottom + window.scrollY + 4}px`;
    pop.style.display = "";
  }, 0));
}

/** A comment and its conversation (IDEAS 38): his messages and the agent's
 *  answers in order, "Reply" while it is not settled — a reply reopens it and
 *  wakes the agent's wait — and "Resolve" when he is satisfied. */
function threadEl(x: Input): HTMLElement {
  const c = el("div", `comment c-${x.status}`);
  const thread = x.thread ?? [];
  const lastBy = thread.length ? thread[thread.length - 1].by : "you";
  // The same everywhere a comment is drawn: Reply always; Resolve until he
  // resolved it — the agent's "done" is its word, his Resolve closes the talk.
  const words = x.resolved ? "resolved by you"
    : x.status === "done" ? "the agent marked it done — resolve it, or reply if it is not"
    : x.status === "open" ? (thread.length ? "your reply — the agent has not read it yet" : "open — the agent has not read it")
    : lastBy === "agent" ? "the agent answered — reply if it is not settled, or resolve" : "the agent has read it";
  // The quoted words first, then the mark and the comment on one line.
  if (x.quote) c.appendChild(el("blockquote", "c-quote", x.quote));
  c.appendChild(el("span", "c-status", x.resolved ? "✓" : x.status === "done" ? "☑" : x.status === "seen" ? "👁" : "●"));
  c.appendChild(el("span", "c-text", x.text));
  c.appendChild(el("span", "c-state", words));
  for (const m of thread) c.appendChild(el("div", m.by === "agent" ? "c-reply" : "c-mine", `${m.by === "agent" ? "↳" : "↪ you:"} ${m.text}`));
  const key = `r:${x.id}`;
  if (commenting === key) {
    const ta = el("textarea", "c-input");
    ta.placeholder = "Your reply — the agent reads it before its next step";
    ta.value = drafts.get(key) ?? "";
    ta.addEventListener("input", () => drafts.set(key, ta.value));
    ta.addEventListener("click", (e) => e.stopPropagation());
    c.appendChild(ta);
    const bar = el("div", "bar");
    bar.appendChild(button("Send reply", "Adds your reply; the comment is open again until the agent answers", () => {
      const text = (drafts.get(key) ?? "").trim();
      if (!text) return;
      send({ type: "reply", id: x.id, text });
      drafts.delete(key);
      commenting = "";
    }, "on"));
    bar.appendChild(button("Cancel", "", () => { commenting = ""; renderMain(); }, "quiet"));
    c.appendChild(bar);
    setTimeout(() => ta.focus(), 0);
  } else {
    const bar = el("div", "bar c-actions");
    bar.appendChild(button("Reply", "Answer the agent — the comment opens again", () => { commenting = key; renderMain(); }, "quiet"));
    if (!x.resolved) bar.appendChild(button("Resolve", "Settled: nothing more for the agent here", () => send({ type: "resolve", id: x.id }), "quiet"));
    c.appendChild(bar);
  }
  return c;
}

function commentButton(target: string, label = "Comment", title = "Say something to the agent about this"): HTMLButtonElement {
  // A plain "Comment" never carries a selection made earlier (fourth audit, C1).
  return button(label, title, () => { commenting = target; quoting = ""; renderMain(); }, "quiet");
}

/** The comment target of the pre-commit as a whole. */
const COMMIT_TARGET = "commit:staged";

// ─────────────────────────────── the diff drawer ───────────────────────────────
//
// A diff opens in a panel along the bottom of the work area (beside the tree,
// full width), not inside its tile: long lines stay readable, the tiles stay
// in place, and the next "Diff" replaces what is shown. Drag its top edge to
// resize; Esc or × closes it.

function allChanges(): ViewChange[] {
  return [...commitCache.values()].flatMap((c) => c.changes);
}

function openDrawer(id: string): void {
  state.drawer = id;
  save();
  renderDrawer();
}

function renderDrawer(): void {
  let box = document.getElementById("drawer");
  const ch = state.drawer ? allChanges().find((x) => x.id === state.drawer) : undefined;
  const main = document.getElementById("main");
  if (!ch || !inCommitView()) {
    box?.remove();
    if (main) main.style.paddingBottom = "";
    return;
  }
  if (!box) {
    box = el("section", "drawer");
    box.id = "drawer";
    document.body.appendChild(box);
  }
  box.textContent = "";
  box.style.setProperty("--hue", String(KIND_HUES[kindIndex(ch.kind)]));
  box.style.height = `${state.drawerH}px`;
  // Along the main column: from its left edge to the right of the window.
  const left = main ? main.getBoundingClientRect().left : 20;
  box.style.left = `${left}px`;
  if (main) main.style.paddingBottom = `${state.drawerH + 16}px`;

  const grip = el("div", "drawer-grip");
  grip.title = "Drag to resize";
  // Pointer capture, as the tree's edge: released outside the tab, the mouse
  // events never came back and the drawer kept following the pointer.
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = state.drawerH;
    try { grip.setPointerCapture(e.pointerId); } catch { /* not capturable: still works inside the tab */ }
    const move = (m: PointerEvent) => {
      state.drawerH = Math.max(120, Math.min(window.innerHeight - 120, h0 + (y0 - m.clientY)));
      box!.style.height = `${state.drawerH}px`;
      if (main) main.style.paddingBottom = `${state.drawerH + 16}px`;
    };
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up); save(); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  box.appendChild(grip);

  const head = el("div", "drawer-head");
  head.appendChild(el("span", "kind", KIND_SIGN[ch.kind]));
  head.appendChild(el("b", undefined, ch.symbol ?? ch.path.split("/").pop()!));
  head.appendChild(el("span", "where", `${ch.file} · ${ch.short}`));
  head.appendChild(el("span", `status ${ch.kind}`, `+${ch.added} −${ch.removed}`));
  const tools = el("span", "drawer-tools");
  if (ch.kind !== "removed") {
    tools.appendChild(button("Open in editor ↗", "The file as it is now, at this symbol",
      () => send({ type: "openAt", path: ch.file, line: ch.lines ? ch.lines.start - 1 : undefined, end: ch.lines ? ch.lines.end - 1 : undefined, symbol: ch.symbol,
        ...(ch.symbol ? {} : { sha: ch.sha, repo: ch.repo, rel: ch.path }) })));
  }
  tools.appendChild(button("Show tile", "Scroll to this change's tile", () => goTo(ch.id), "quiet"));
  tools.appendChild(button("Where ⌖", "Show it in the project tree", () => select(ch.id, true), "quiet"));
  tools.appendChild(button("×", "Close (Esc)", () => { openDrawer(""); renderMain(); }, "quiet"));
  head.appendChild(tools);
  if (ch.why) head.appendChild(htmlEl("span", "drawer-why", ch.why));
  box.appendChild(head);

  const body = el("div", "drawer-body");
  const got = diffCache.get(ch.id);
  if (got) body.innerHTML = got;
  else {
    body.appendChild(el("div", "pending", "Reading the diff…"));
    if (!diffPending.has(ch.id)) {
      diffPending.add(ch.id);
      send({ type: "diff", key: ch.id, repo: ch.repo, sha: ch.sha, path: ch.path, start: ch.lines?.start, end: ch.lines?.end, gen });
    }
  }
  box.appendChild(body);
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.drawer) { openDrawer(""); renderMain(); }
});
window.addEventListener("resize", () => renderDrawer());

// ─────────────────────────────── the tree ───────────────────────────────
//
// "Where is the thing I am looking at": the project as folders → files →
// classes → methods, loaded one folder / file at a time. What the lens touches
// is coloured with its group's hue; the rest is muted. A click on a touched
// element shows its tile on the right; on anything else, opens the code.


const dirs = new Map<string, Entry[]>();
const outlines = new Map<string, OutlineNode[]>();
const asked = new Set<string>();
let byFile = new Map<string, Touched[]>();
/** Folder → top-level groups touching something inside it. */
let byDir = new Map<string, Set<number>>();

const hueOf = (group: number) => (inCommitView() ? KIND_HUES[group] ?? 0 : HUES[group % HUES.length]);
const parentDirs = (file: string): string[] => {
  const parts = file.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/")).concat([""]);
};

function indexTouched(): void {
  byFile = new Map();
  byDir = new Map();
  for (const t of treeTouched()) {
    if (!byFile.has(t.file)) byFile.set(t.file, []);
    byFile.get(t.file)!.push(t);
    for (const d of parentDirs(t.file)) {
      if (!byDir.has(d)) byDir.set(d, new Set());
      byDir.get(d)!.add(t.group);
    }
  }
  // One tree for the whole lens, whichever card is on (his ask): switching
  // between the analysis, a commit or pre-commit changes the marks, never what
  // is open. It opens by itself only on the first look at a lens, and when the
  // agent's rewrite of the analysis touches a file it did not before.
  const analysisFiles = [...new Set((lens?.touched ?? []).map((t) => t.file))].sort();
  const seed = lens ? `${lens.file}\n${analysisFiles.join("\n")}` : "";
  if (lens && state.treeSeed !== seed) {
    const first = !state.treeSeed.startsWith(lens.file + "\n");
    const before = new Set(first ? [] : state.treeSeed.split("\n").slice(1));
    if (first) state.treeOpen = ["d:"];
    state.treeSeed = seed;
    for (const f of analysisFiles.filter((x) => !before.has(x))) {
      for (const d of parentDirs(f)) toggleIn(state.treeOpen, "d:" + d, true);
      toggleIn(state.treeOpen, "f:" + f, true);
    }
    save();
  }
}

const isOpen = (key: string) => state.treeOpen.includes(key);

function toggleOpen(key: string): void {
  toggleIn(state.treeOpen, key, !isOpen(key));
  save();
  renderTree();
}

/** A tile's symbol and an outline path name the same thing if they are equal,
 *  or the outline adds outer names (a module, a companion object). */
function sameSymbol(tileSymbol: string, dotted: string): boolean {
  const a = tileSymbol.replace(/["'`]/g, "");
  return a === dotted || dotted.endsWith("." + a);
}

function renderTree(): void {
  const box = document.getElementById("tree");
  if (!box || !lens) return;
  const scroll = box.scrollTop;
  box.textContent = "";

  const head = el("div", "tree-head");
  head.appendChild(el("span", "label", "Where it lives"));
  head.appendChild(button(state.treeOnly ? "Everything" : "Only touched",
    state.treeOnly ? "Show the whole project, untouched parts muted" : "Hide what the lens does not touch",
    () => { state.treeOnly = !state.treeOnly; save(); renderTree(); }, "quiet"));
  box.appendChild(head);
  // One-shot actions that change the tree's state (his correction: not view
  // modes) — after one, open by click whatever is of interest, as always.
  const levels = el("div", "tree-levels");
  const act = (label: string, title: string, fold: (open: string[]) => string[]) =>
    levels.appendChild(button(label, title, () => { state.treeOpen = fold(state.treeOpen); save(); renderTree(); }, "quiet"));
  act("Collapse files", "Collapse the content of every open file; folders stay as they are — the smallest element is a file",
    (open) => open.filter((k) => !k.startsWith("f:") && !k.startsWith("s:") && !k.startsWith("c:")));
  act("Collapse folders", "Collapse every folder down to the root: only what is at the root shows",
    () => ["d:"]);
  act("Collapse untouched", "Collapse everything the lens does not touch and open the way to what it touches; nothing is hidden",
    () => ["d:", ...[...byDir.keys()].map((d) => "d:" + d), ...[...byFile.keys()].map((f) => "f:" + f)]);
  box.appendChild(levels);

  const legend = el("div", "legend");
  (inCommitView() ? KIND_NAMES : lens.groupTitles).forEach((title, i) => {
    const row = el("div", "legend-row");
    const dot = el("span", "dot");
    dot.style.setProperty("--h", String(hueOf(i)));
    row.append(dot, el("span", undefined, title.replace(/^\d+\s*·\s*/, "")));
    legend.appendChild(row);
  });
  box.appendChild(legend);

  const rootKey = "d:";
  if (!isOpen(rootKey) && !state.treeOpen.length) state.treeOpen.push(rootKey);
  box.appendChild(dirNode("", lens.baseName, 0));
  box.scrollTop = scroll;
}

function row(depth: number, cls: string): HTMLElement {
  const r = el("div", `trow ${cls}`);
  r.style.paddingLeft = `${depth * 0.95 + 0.3}em`;
  return r;
}

function dots(groups: Iterable<number>): HTMLElement {
  const box = el("span", "dots");
  for (const g of groups) {
    const d = el("span", "dot");
    d.style.setProperty("--h", String(hueOf(g)));
    box.appendChild(d);
  }
  return box;
}

function twisty(open: boolean, has = true): HTMLElement {
  return el("span", "twisty", has ? (open ? "▾" : "▸") : "");
}

function dirNode(rel: string, name: string, depth: number): HTMLElement {
  const wrap = el("div");
  const groups = byDir.get(rel);
  const key = "d:" + rel;
  const open = isOpen(key);
  const r = row(depth, groups ? "hit dir" : "muted dir");
  if (groups) r.style.setProperty("--hue", String(hueOf([...groups][0])));
  r.append(twisty(open), el("span", "ticon", "▤"), el("span", "tname", name));
  if (groups) r.appendChild(dots(groups));
  r.addEventListener("click", () => toggleOpen(key));
  wrap.appendChild(r);
  if (!open) return wrap;

  const entries = dirs.get(rel);
  if (!entries) {
    if (!asked.has(key)) { asked.add(key); send({ type: "list", path: rel, gen }); }
    wrap.appendChild(row(depth + 1, "muted pending").appendChild(el("span", undefined, "…")).parentElement!);
    return wrap;
  }
  for (const e of entries) {
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (state.treeOnly && !(e.dir ? byDir.has(child) : byFile.has(child))) continue;
    wrap.appendChild(e.dir ? dirNode(child, e.name, depth + 1) : fileNode(child, e.name, depth + 1));
  }
  return wrap;
}

function langBadge(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return ({ py: "Py", sql: "SQL", kt: "Kt", kts: "Kt", rs: "Rs", yml: "Y", yaml: "Y", md: "M↓", toml: "T", json: "{}", ts: "TS", js: "JS", tf: "TF", html: "<>", wgsl: "WG" } as Record<string, string>)[ext] ?? "·";
}

function fileNode(rel: string, name: string, depth: number): HTMLElement {
  const wrap = el("div");
  const ts = byFile.get(rel) ?? [];
  const key = "f:" + rel;
  const open = isOpen(key);
  const fileTiles = ts.filter((t) => !t.symbol);
  const sel = ts.some((t) => t.id === state.selected && !t.symbol);
  const r = row(depth, `${ts.length ? "hit" : "muted"} file${sel ? " sel" : ""}`);
  if (ts.length) r.style.setProperty("--hue", String(hueOf(ts[0].group)));
  r.dataset.key = key;
  const tw = twisty(open);
  tw.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(key); });
  r.append(tw, el("span", "ticon lang", langBadge(name)), el("span", "tname", name));
  if (ts.length) r.appendChild(dots(new Set(ts.map((t) => t.group))));
  r.appendChild(openButton(rel));
  // A file the lens names as a whole goes to its tile; otherwise it unfolds.
  r.addEventListener("click", () => (fileTiles.length ? cycle(fileTiles) : toggleOpen(key)));
  wrap.appendChild(r);
  if (!open) return wrap;

  const nodes = outlines.get(rel);
  if (!nodes) {
    if (!asked.has(key)) { asked.add(key); send({ type: "outline", path: rel, gen }); }
    const p = row(depth + 1, "muted pending");
    p.appendChild(el("span", undefined, "reading…"));
    wrap.appendChild(p);
    return wrap;
  }
  if (!nodes.length) {
    const p = row(depth + 1, "muted pending");
    p.appendChild(el("span", undefined, "no outline"));
    wrap.appendChild(p);
  }
  for (const n of nodes) {
    const s = symNode(rel, n, [], depth + 1, ts);
    if (s) wrap.appendChild(s);
  }
  return wrap;
}

const KIND_ICON: Record<string, string> = { class: "C", function: "ƒ", method: "m", constant: "K", cte: "CTE", macro: "{%", item: "•", block: "□" };

function symNode(file: string, n: OutlineNode, parents: string[], depth: number, ts: Touched[]): HTMLElement | null {
  const dotted = [...parents, n.name].join(".");
  const hits = ts.filter((t) => t.symbol && sameSymbol(t.symbol, dotted));
  const below = (x: OutlineNode, path: string[]): boolean =>
    x.children.some((c) => ts.some((t) => t.symbol && sameSymbol(t.symbol, [...path, c.name].join("."))) || below(c, [...path, c.name]));
  const inner = below(n, [...parents, n.name]);
  if (state.treeOnly && !hits.length && !inner) return null;
  // Constants and plain values crowd a file (colour codes, loggers); show
  // them only when the lens names them.
  if ((n.kind === "constant" || n.kind === "item") && !hits.length && !inner) return null;

  const wrap = el("div");
  const key = `s:${file}#${dotted}`;
  const has = n.children.length > 0;
  // On the way to a touched element: open unless the user closed it ("c:").
  const toggleKey = inner ? "c:" + key : key;
  const open = inner ? !isOpen(toggleKey) : isOpen(key);
  const sel = hits.some((t) => t.id === state.selected);
  const r = row(depth, `${hits.length ? "hit" : inner ? "path" : "muted"} sym${sel ? " sel" : ""}`);
  const groups = new Set(hits.map((t) => t.group));
  if (hits.length) r.style.setProperty("--hue", String(hueOf(hits[0].group)));
  r.dataset.key = key;
  const tw = twisty(open, has);
  if (has) tw.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(toggleKey); });
  r.append(tw, el("span", `ticon k-${n.kind}`, KIND_ICON[n.kind] ?? "·"), el("span", "tname", n.name));
  if (hits.length) {
    r.appendChild(dots(groups));
    if (hits.some((t) => t.status === "proposed")) r.appendChild(el("span", "tstatus", "proposed"));
  }
  r.appendChild(openButton(file, n));
  r.title = hits.length ? hits.map((t) => t.title).join(" · ") : `${n.kind} · lines ${n.start + 1}–${n.end + 1}`;
  r.addEventListener("click", () => {
    if (hits.length) cycle(hits);
    else send({ type: "openAt", path: file, line: n.start, end: n.end });
  });
  wrap.appendChild(r);
  if (open) {
    for (const c of n.children) {
      const s = symNode(file, c, [...parents, n.name], depth + 1, ts);
      if (s) wrap.appendChild(s);
    }
  }
  return wrap;
}

function openButton(file: string, n?: OutlineNode): HTMLElement {
  const b = el("span", "topen", "↗");
  b.title = "Open in the editor";
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    send({ type: "openAt", path: file, line: n?.start, end: n?.end });
  });
  return b;
}

/** Several tiles on one element: each click shows the next. */
function cycle(hits: Touched[]): void {
  const i = hits.findIndex((t) => t.id === state.selected);
  goTo(hits[(i + 1) % hits.length].id);
}

/** Open the tree down to a tile and mark it. */
function revealInTree(id: string, scroll: boolean): void {
  const t = treeTouched().find((x) => x.id === id);
  if (state.treeHidden) return;
  if (!t) { renderTree(); return; }   // not in the tree: still clear the old mark
  for (const d of parentDirs(t.file)) toggleIn(state.treeOpen, "d:" + d, true);
  toggleIn(state.treeOpen, "f:" + t.file, true);
  save();
  renderTree();
  if (!scroll) return;
  const target = document.querySelector<HTMLElement>("#tree .trow.sel")
    ?? document.querySelector<HTMLElement>(`#tree .trow[data-key="${CSS.escape("f:" + t.file)}"]`);
  target?.scrollIntoView({ block: "nearest" });
}

/** Tiles the agent removed: no longer open, shown with code, or selected. */
function forgetGone(): void {
  if (!lens) return;
  const ids = new Set<string>();
  const walk = (ts: ViewTile[]) => ts.forEach((t) => { ids.add(t.id); walk(t.tiles); });
  const groups = (gs: ViewGroup[]) => gs.forEach((g) => { walk(g.tiles); groups(g.groups); });
  groups(lens.groups);
  state.open = state.open.filter((id) => ids.has(id));
  state.code = state.code.filter((id) => ids.has(id));
  if (!ids.has(state.selected)) state.selected = "";
  save();
}

// ─────────────────────────────── messages ───────────────────────────────

window.addEventListener("message", (e: MessageEvent<ToTab>) => {
  const m = e.data;
  switch (m.type) {
    case "lens":
      lens = m.lens;
      gen = m.gen;
      // A new version of the lens: files may have changed on disk too.
      codeCache.clear();
      codePending.clear();
      commitCache.clear();
      commitPending.clear();
      diffCache.clear();
      diffPending.clear();
      if (!["analysis", "prepush", "staged", "pr"].includes(state.view) && !lens.commits.some((c) => c.sha === state.view)) state.view = "analysis";
      if (state.view === "staged" && !lens.stages.precommit) state.view = "analysis";   // committed meanwhile
      dirs.clear();
      outlines.clear();
      asked.clear();
      forgetGone();
      indexTouched();
      render();
      break;
    case "list":
      if (m.gen !== gen) break;
      dirs.set(m.path, m.entries);
      renderTree();
      break;
    case "outline":
      if (m.gen !== gen) break;
      outlines.set(m.path, m.nodes);
      renderTree();
      break;
    case "code":
      if (m.gen !== gen || (m.colour ?? 0) !== colour) break;
      codePending.delete(m.id);
      codeCache.set(m.id, m);
      if (lens) rerenderTile(m.id);
      break;
    case "commit":
      if (m.gen !== gen) break;
      commitPending.delete(m.data.sha);
      commitCache.set(m.data.sha, m.data);
      if (inCommitView()) { indexTouched(); renderTree(); renderMain(); }
      break;
    case "diff":
      if (m.gen !== gen) break;
      diffPending.delete(m.key);
      diffCache.set(m.key, m.html);
      if (m.key === state.drawer) renderDrawer();
      break;
    case "skew":
      skew = m;
      showSkew();
      break;
    case "recolour":
      // New colours: everything fetched so far is in the old ones. Only the
      // code's colour epoch moves: bumping `gen` made the next Approve refused
      // and left tree/commit/diff requests pending forever (third audit, U1–U2).
      colour++;
      codeCache.clear();
      codePending.clear();
      if (lens) renderMain();
      break;
    case "error":
      // Nothing may draw the old lens over the error now.
      lens = undefined;
      app.textContent = "";
      app.appendChild(el("p", "warn big", m.message));
      break;
  }
});

send({ type: "ready" });
