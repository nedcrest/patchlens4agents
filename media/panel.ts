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

import type { Touched, ViewGroup, ViewLens, ViewTile } from "../src/panel";
import type { OutlineNode } from "../src/resolve/symbols";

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
  /** Tree text size as a multiple of the UI text. */
  treeScale: number;
  /** The tile looked at last, marked in both views. */
  selected: string;
}

const vscode = acquireVsCodeApi();
const state: State = {
  open: [], code: [], groups: {}, filter: "", treeOpen: [], treeOnly: false, treeSeed: "", treeHidden: false, selected: "", tileW: 340, treeW: 460, treeScale: 1.5,
  ...(vscode.getState() ?? {}),
};
const save = () => vscode.setState(state);

const app = document.getElementById("app")!;
let lens: ViewLens | undefined;
/** Fetched code by tile id; cleared when the lens reloads. */
const codeCache = new Map<string, CodeMsg>();
/** Code asked for and not answered yet: one request per tile, however often it redraws. */
const codePending = new Set<string>();
/** The host's number for the lens on screen; replies for another one are dropped. */
let gen = 0;

interface CodeMsg { type: "code"; id: string; html?: string; lines?: string; cut?: number; via?: string; problem?: string }

// ─────────────────────────────── helpers ───────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** HTML made by the extension from markdown-it with raw HTML disabled. */
function htmlEl(tag: "div" | "span" | "p", cls: string, html: string): HTMLElement {
  const e = el(tag, cls);
  e.innerHTML = html;
  return e;
}

/** A width slider bound to a CSS variable; the value is remembered. */
function slider(label: string, title: string, key: "tileW" | "treeW" | "treeScale", min: number, max: number, step = 10): HTMLElement {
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

function render(): void {
  if (!lens) return;
  app.textContent = "";

  const head = el("header", "head");
  const line = el("div", "head-line");
  if (lens.task) line.appendChild(el("span", "task", lens.task));
  line.appendChild(el("h1", undefined, lens.title));
  head.appendChild(line);
  const meta = [lens.created, lens.agent, `${lens.tileCount} tiles`, lens.repos.length ? lens.repos.join(", ") : ""].filter(Boolean);
  head.appendChild(el("div", "meta", meta.join(" · ")));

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
    tools.appendChild(slider("Tree", "How wide the project tree is", "treeW", 260, 1000));
    tools.appendChild(slider("Tree text", "How large the tree's text is", "treeScale", 0.8, 2, 0.05));
  }
  tools.appendChild(button(state.treeHidden ? "Show tree" : "Hide tree", "The project tree on the left: where each tile lives",
    () => { state.treeHidden = !state.treeHidden; save(); render(); }, "quiet"));
  // Named after the file it opens: agents write YAML, JSON still works.
  const format = /\.ya?ml$/i.test(lens.file) ? "YAML" : "JSON";
  tools.appendChild(button(format, `Open the lens file (${format})`, () => vscode.postMessage({ type: "raw" }), "quiet"));
  head.appendChild(tools);
  app.appendChild(head);

  const layout = el("div", `layout${state.treeHidden ? " no-tree" : ""}`);
  const aside = el("aside", "tree");
  aside.id = "tree";
  const main = el("main");
  main.id = "main";
  layout.append(aside, main);
  app.appendChild(layout);
  document.documentElement.style.setProperty("--headH", `${head.offsetHeight}px`);
  if (!state.treeHidden) renderTree();
  renderMain();
}

function renderMain(): void {
  if (!lens) return;
  const main = document.getElementById("main");
  if (!main) return render();
  const scroll = window.scrollY;
  main.textContent = "";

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
      () => { select(t.id); vscode.postMessage({ type: "open", id: t.id }); }));
    bar.appendChild(button("Where ⌖", "Show where this lives in the project tree", () => select(t.id, true), "quiet"));
  }
  if (bar.childNodes.length) box.appendChild(bar);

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
    if ((e.target as HTMLElement).closest("button, a, .code, .details, .change")) return;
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
      vscode.postMessage({ type: "code", id, gen });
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

// ─────────────────────────────── the tree ───────────────────────────────
//
// "Where is the thing I am looking at": the project as folders → files →
// classes → methods, loaded one folder / file at a time. What the lens touches
// is coloured with its group's hue; the rest is muted. A click on a touched
// element shows its tile on the right; on anything else, opens the code.

interface Entry { name: string; dir: boolean }

const dirs = new Map<string, Entry[]>();
const outlines = new Map<string, OutlineNode[]>();
const asked = new Set<string>();
let byFile = new Map<string, Touched[]>();
/** Folder → top-level groups touching something inside it. */
let byDir = new Map<string, Set<number>>();

const hueOf = (group: number) => HUES[group % HUES.length];
const parentDirs = (file: string): string[] => {
  const parts = file.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/")).concat([""]);
};

function indexTouched(): void {
  byFile = new Map();
  byDir = new Map();
  for (const t of lens?.touched ?? []) {
    if (!byFile.has(t.file)) byFile.set(t.file, []);
    byFile.get(t.file)!.push(t);
    for (const d of parentDirs(t.file)) {
      if (!byDir.has(d)) byDir.set(d, new Set());
      byDir.get(d)!.add(t.group);
    }
  }
  // Open the way to everything the lens touches — on first look, and again
  // when the agent's rewrite touches something new (what the user closed by
  // hand stays closed otherwise).
  const seed = lens ? `${lens.file}\n${[...byFile.keys()].sort().join("\n")}` : "";
  if (lens && state.treeSeed !== seed) {
    if (!state.treeSeed.startsWith(lens.file + "\n")) state.treeOpen = [];
    state.treeSeed = seed;
    for (const d of byDir.keys()) toggleIn(state.treeOpen, "d:" + d, true);
    for (const f of byFile.keys()) toggleIn(state.treeOpen, "f:" + f, true);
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

  const legend = el("div", "legend");
  lens.groupTitles.forEach((title, i) => {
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
    if (!asked.has(key)) { asked.add(key); vscode.postMessage({ type: "list", path: rel, gen }); }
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
  return ({ py: "Py", sql: "SQL", kt: "Kt", kts: "Kt", yml: "Y", yaml: "Y", md: "M↓", toml: "T", json: "{}", ts: "TS", js: "JS", tf: "TF" } as Record<string, string>)[ext] ?? "·";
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
    if (!asked.has(key)) { asked.add(key); vscode.postMessage({ type: "outline", path: rel, gen }); }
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
    else vscode.postMessage({ type: "openAt", path: file, line: n.start, end: n.end });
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
    vscode.postMessage({ type: "openAt", path: file, line: n?.start, end: n?.end });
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
  const t = lens?.touched.find((x) => x.id === id);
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

window.addEventListener("message", (e: MessageEvent) => {
  const m = e.data as { type: string } & Record<string, unknown>;
  switch (m.type) {
    case "lens":
      lens = m.lens as ViewLens;
      gen = Number(m.gen ?? 0);
      // A new version of the lens: files may have changed on disk too.
      codeCache.clear();
      codePending.clear();
      dirs.clear();
      outlines.clear();
      asked.clear();
      forgetGone();
      indexTouched();
      render();
      break;
    case "list":
      if (m.gen !== gen) break;
      dirs.set(String(m.path ?? ""), m.entries as Entry[]);
      renderTree();
      break;
    case "outline":
      if (m.gen !== gen) break;
      outlines.set(String(m.path), m.nodes as OutlineNode[]);
      renderTree();
      break;
    case "code": {
      const c = m as unknown as CodeMsg & { gen?: number };
      if (c.gen !== gen) break;
      codePending.delete(c.id);
      codeCache.set(c.id, c);
      if (lens) rerenderTile(c.id);
      break;
    }
    case "recolour":
      // New colours: everything fetched so far is in the old ones.
      gen += 0.5;   // replies already on their way are now stale
      codeCache.clear();
      codePending.clear();
      if (lens) renderMain();
      break;
    case "error":
      // Nothing may draw the old lens over the error now.
      lens = undefined;
      app.textContent = "";
      app.appendChild(el("p", "warn big", String(m.message)));
      break;
  }
});

vscode.postMessage({ type: "ready" });
