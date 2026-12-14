// The dbt lineage of a lens (IDEAS 23): the models its tiles name, left to
// right like dbt docs' lineage graph — upstream on the left, arrows to what
// is built from it.
//
// Two sources of arrows, both bounded by the lens: `ref()` in the files of
// models the lens names (only between models on the lens — never walking the
// project upstream or downstream; PatchLens is not a scanner), and the links
// the agent wrote between dbt tiles.
//
// `refsOf` and `lineage` are pure; `readLineage` reads the model files.

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { layers } from "./flow";
import { dbtFile } from "./resolve/dbt";
import { inside } from "./resolve/paths";
import type { Group, Lens, Tile } from "./lens";

export interface LineageNode {
  /** The model's name; also the node's id. */
  model: string;
  /** The tile to go to: the one naming the whole model, else the first. */
  tile: string;
  title: string;
  /** Index of the tile's top-level group: its colour. */
  group: number;
}

/** Upstream `from`, downstream `to`. `via`: ref() in the SQL, the agent's link, or both. */
export interface LineageEdge { from: string; to: string; label: string; via: "ref" | "link" | "both" }

export interface Lineage {
  nodes: LineageNode[];
  /** Model names per column, upstream first. */
  columns: string[][];
  /** Models on the lens with no arrow to another model on it. */
  loose: string[];
  edges: LineageEdge[];
}

/** What `lineage` needs of a tile. */
export interface LineageTile {
  id: string; title: string; group: number; model: string; whole: boolean;
  links: { to: string; label?: string }[];
}

/** The model names a model's SQL (or Python) refers to with `ref()`. */
export function refsOf(text: string): string[] {
  const code = text
    .replace(/\{#[\s\S]*?#\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/--[^\n]*/g, "");
  const out = new Set<string>();
  const re = /\bref\s*\(\s*(['"])([^'"]+)\1\s*(?:,\s*(['"])([^'"]+)\3)?/g;
  for (const m of code.matchAll(re)) out.add(m[4] ?? m[2]);   // ref('package', 'model') names the model second
  return [...out];
}

/** The dbt model a tile names: `dbt:`, or a `path` to a .sql/.py file under a models folder. */
export function modelOf(t: { dbt?: string; path?: string }): string | undefined {
  if (t.dbt) return t.dbt;
  if (t.path && /(^|\/)models\/.*\.(sql|py)$/.test(t.path)) return t.path.split("/").pop()!.replace(/\.(sql|py)$/, "");
  return undefined;
}

/** The graph, or undefined when fewer than two models are related. */
export function lineage(tiles: LineageTile[], textOf: Map<string, string>): Lineage | undefined {
  // One node per model; the tile naming the whole model (no symbol) stands for it.
  // Lens order is kept: it is the order the agent explained them in.
  const nodes = new Map<string, LineageNode>();
  for (const t of tiles) {
    const n = nodes.get(t.model);
    const take = { model: t.model, tile: t.id, title: t.title, group: t.group };
    if (!n) nodes.set(t.model, take);
    else if (t.whole && !tiles.find((x) => x.id === n.tile)!.whole) nodes.set(t.model, take);
  }
  const edges: LineageEdge[] = [];
  const at = new Map<string, LineageEdge>();
  const add = (from: string, to: string, label: string, via: "ref" | "link") => {
    if (from === to) return;
    const had = at.get(`${from}\u0000${to}`);
    if (had) {
      if (had.via !== via) had.via = "both";
      if (via === "link") had.label = label;          // the agent's word over "ref"
      return;
    }
    const e = { from, to, label, via };
    at.set(`${from}\u0000${to}`, e);
    edges.push(e);
  };
  for (const model of nodes.keys()) {
    for (const up of refsOf(textOf.get(model) ?? "")) if (nodes.has(up)) add(up, model, "ref", "ref");
  }
  const modelOfTile = new Map(tiles.map((t) => [t.id, t.model]));
  for (const t of tiles) {
    for (const l of t.links) {
      const to = modelOfTile.get(l.to);
      if (to) add(t.model, to, l.label ?? "feeds", "link");
    }
  }
  if (!edges.length) return undefined;
  // `layers` puts an edge's `to` on the left: hand it downstream → upstream.
  const { columns, loose } = layers([...nodes.keys()], edges.map((e) => ({ from: e.to, to: e.from })));
  return { nodes: [...nodes.values()], columns, loose, edges };
}

/** Reads the files of the models the tiles name and builds the graph. */
export async function readLineage(
  base: string,
  tiles: (LineageTile & { path?: string })[],
): Promise<Lineage | undefined> {
  // Only models and seeds are nodes: a name that finds no file (check reports
  // it) or finds a macro is not drawn.
  const textOf = new Map<string, string>();
  const fileOf = new Map<string, string | undefined>();
  for (const t of tiles) {
    if (fileOf.has(t.model)) continue;
    // A path stays inside the base, as everywhere else (third audit, 3.5).
    const abs = t.path ? inside(base, t.path) : await dbtFile(base, t.model);
    const ok = !!abs && !abs.split(path.sep).includes("macros");
    fileOf.set(t.model, ok ? abs : undefined);
    if (!ok || !/\.(sql|py)$/.test(abs!)) continue;
    try { textOf.set(t.model, await fs.readFile(abs!, "utf8")); } catch { fileOf.set(t.model, undefined); }
  }
  return lineage(tiles.filter((t) => fileOf.get(t.model)), textOf);
}

/** Every tile of the lens that names a dbt model, in lens order. */
export function lineageTiles(lens: Lens): (LineageTile & { path?: string })[] {
  const out: (LineageTile & { path?: string })[] = [];
  const visit = (t: Tile, group: number) => {
    const model = modelOf(t);
    if (model) out.push({ id: t.id, title: t.title, group, model, whole: !t.symbol && !t.range, links: t.links, path: t.dbt ? undefined : t.path });
    t.tiles.forEach((c) => visit(c, group));
  };
  const walk = (g: Group, top: number) => { g.tiles.forEach((t) => visit(t, top)); g.groups.forEach((c) => walk(c, top)); };
  lens.groups.forEach((g, i) => walk(g, i));
  return out;
}
