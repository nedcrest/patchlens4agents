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

import type { ViewGroup, ViewLens, ViewTile } from "../src/panel";

declare function acquireVsCodeApi(): {
  postMessage(m: unknown): void;
  getState(): State | undefined;
  setState(s: State): void;
};

interface State { open: string[]; code: string[]; groups: Record<string, boolean>; filter: string }

const vscode = acquireVsCodeApi();
const state: State = { open: [], code: [], groups: {}, filter: "", ...(vscode.getState() ?? {}) };
const save = () => vscode.setState(state);

const app = document.getElementById("app")!;
let lens: ViewLens | undefined;
/** Fetched code by tile id; cleared when the lens reloads. */
const codeCache = new Map<string, CodeMsg>();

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
  const scroll = window.scrollY;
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
  filter.addEventListener("input", () => { state.filter = filter.value; save(); applyFilter(); });
  tools.appendChild(filter);
  tools.appendChild(button("Expand all", "Open every group and tile", () => setAll(true)));
  tools.appendChild(button("Collapse all", "Close every group, tile and code segment", () => setAll(false)));
  tools.appendChild(button("JSON", "Open the lens file", () => vscode.postMessage({ type: "raw" }), "quiet"));
  head.appendChild(tools);
  app.appendChild(head);

  if (lens.problems.length) {
    const d = el("details", "problems");
    d.appendChild(el("summary", undefined, `${lens.problems.length} problem${lens.problems.length > 1 ? "s" : ""} in the lens file`));
    const ul = el("ul");
    lens.problems.forEach((p) => ul.appendChild(el("li", undefined, p)));
    d.appendChild(ul);
    app.appendChild(d);
  }

  if (lens.extract) {
    const box = el("section", "extract");
    box.appendChild(el("div", "label", "In short"));
    box.appendChild(htmlEl("div", "md", lens.extract));
    app.appendChild(box);
  }

  lens.groups.forEach((g, i) => app.appendChild(groupEl(g, 0, HUES[i % HUES.length])));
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
  d.addEventListener("toggle", () => { state.groups[g.id] = d.open; save(); });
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
  const box = el("article", `tile st-${t.status}${open ? " open" : ""}`);
  box.dataset.id = t.id;
  box.dataset.d = String(depth);
  box.style.setProperty("--d", String(depth));
  box.dataset.text = [t.title, t.where ?? "", stripTags(t.summary), t.tags.join(" ")].join(" ").toLowerCase();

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
      () => vscode.postMessage({ type: "open", id: t.id })));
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
    vscode.postMessage({ type: "code", id });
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

// ─────────────────────────────── actions ───────────────────────────────

function toggleTile(id: string): void {
  toggleIn(state.open, id, !state.open.includes(id));
  save();
  rerenderTile(id);
}

function toggleCode(id: string): void {
  toggleIn(state.code, id, !state.code.includes(id));
  save();
  rerenderTile(id);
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
  if (!t || !old) return render();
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
  if (state.filter) { state.filter = ""; }
  save();
  render();
  const node = tileNode(id);
  if (!node) return;
  for (let d = node.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  node.scrollIntoView({ behavior: "smooth", block: "center" });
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
  render();
}

function applyFilter(): void {
  const q = state.filter.trim().toLowerCase();
  app.querySelectorAll<HTMLElement>(".tile").forEach((t) => {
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

// ─────────────────────────────── messages ───────────────────────────────

window.addEventListener("message", (e: MessageEvent) => {
  const m = e.data as { type: string } & Record<string, unknown>;
  switch (m.type) {
    case "lens":
      lens = m.lens as ViewLens;
      codeCache.clear();
      render();
      break;
    case "code":
      codeCache.set((m as unknown as CodeMsg).id, m as unknown as CodeMsg);
      rerenderTile((m as unknown as CodeMsg).id);
      break;
    case "recolour":
      codeCache.clear();
      render();
      break;
    case "error":
      app.textContent = "";
      app.appendChild(el("p", "warn big", String(m.message)));
      break;
  }
});

vscode.postMessage({ type: "ready" });
