// The lens file as written by an agent (schema/lens.schema.json), and its
// normalised form: every tile gets an id, ranges become one shape, and the
// problems found are collected instead of thrown — a lens with one bad tile
// should still show the other ninety-nine.
//
// No `vscode` import: this file is unit-tested under plain Node.

import { parse as parseYaml } from "yaml";

export type Status = "context" | "proposed" | "changed";

export interface RawRange { start: number; end: number }

export interface RawTile {
  id?: string;
  title: string;
  summary: string;
  details?: string;
  path?: string;
  symbol?: string;
  range?: RawRange | string;
  dbt?: string;
  status?: Status;
  change?: { old?: string; new: string; why?: string };
  links?: (string | { to: string; label?: string })[];
  tags?: string[];
  tiles?: RawTile[];
}

export interface RawGroup {
  id?: string;
  title: string;
  summary?: string;
  open?: boolean;
  groups?: RawGroup[];
  tiles?: RawTile[];
}

export interface RawLens {
  version: 1;
  task?: string;
  title: string;
  created?: string;
  agent?: string;
  repos?: string[];
  extract?: string;
  groups: RawGroup[];
}

/** Lines, 1-based inclusive — the way people and agents count them. */
export interface LineSpan { start: number; end: number }

export interface Tile {
  id: string;
  title: string;
  summary: string;
  details?: string;
  path?: string;
  symbol?: string;
  range?: LineSpan;
  dbt?: string;
  status: Status;
  change?: { old?: string; new: string; why?: string };
  links: { to: string; label?: string }[];
  tags: string[];
  tiles: Tile[];
}

export interface Group {
  id: string;
  title: string;
  summary?: string;
  open: boolean;
  groups: Group[];
  tiles: Tile[];
}

export interface Lens {
  task?: string;
  title: string;
  created?: string;
  agent?: string;
  repos: string[];
  extract?: string;
  groups: Group[];
  /** Every tile by id, nested ones included. */
  byId: Map<string, Tile>;
  problems: string[];
}

export function parseRange(r: RawRange | string | undefined): LineSpan | undefined {
  if (r === undefined) return undefined;
  if (typeof r === "string") {
    const m = /^(\d+)(?:-(\d+))?$/.exec(r.trim());
    if (!m) return undefined;
    const start = Number(m[1]);
    return { start, end: m[2] ? Number(m[2]) : start };
  }
  if (Number.isInteger(r.start) && Number.isInteger(r.end)) return { start: r.start, end: r.end };
  return undefined;
}

/** JSON or YAML, by the file name: YAML is what agents author (code blocks
 *  need no escaping); JSON keeps working. */
export function readLensText(text: string, file = "lens.json"): unknown {
  return /\.ya?ml$/i.test(file) ? parseYaml(text) : JSON.parse(text);
}

export const isLensFile = (name: string) => /\.(json|ya?ml)$/i.test(name);

/** Parse and normalise. Throws only when the text is not a lens at all. */
export function parseLens(text: string, file = "lens.json"): Lens {
  const raw = readLensText(text, file) as RawLens;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.groups)) {
    throw new Error("not a lens: no 'groups' array");
  }
  const problems: string[] = [];
  const byId = new Map<string, Tile>();
  let anon = 0;

  const tile = (t: RawTile, where: string): Tile | undefined => {
    if (!t || typeof t.title !== "string") {
      problems.push(`${where}: a tile without a title was skipped`);
      return undefined;
    }
    const base = t.id ?? (t.path || t.dbt ? `${t.path ?? "dbt:" + t.dbt}${t.symbol ? "#" + t.symbol : ""}` : `tile-${++anon}`);
    let id = base;
    for (let n = 2; byId.has(id); n++) id = `${base}~${n}`;
    if (t.id && id !== t.id) problems.push(`id '${t.id}' is used twice; the second is '${id}'`);
    const range = parseRange(t.range);
    if (t.range !== undefined && !range) problems.push(`${t.title}: range '${JSON.stringify(t.range)}' is not lines`);
    if (range && range.end < range.start) problems.push(`${t.title}: range ends before it starts`);
    if (t.status === "proposed" && !t.change) problems.push(`${t.title}: proposed, but no 'change'`);
    const out: Tile = {
      id,
      title: t.title,
      summary: typeof t.summary === "string" ? t.summary : "",
      details: t.details,
      path: t.path,
      symbol: t.symbol,
      range,
      dbt: t.dbt,
      status: t.status ?? "context",
      change: t.change,
      links: (t.links ?? []).map((l) => (typeof l === "string" ? { to: l } : l)),
      tags: t.tags ?? [],
      tiles: [],
    };
    byId.set(id, out);
    out.tiles = (t.tiles ?? []).map((c) => tile(c, t.title)).filter((c): c is Tile => !!c);
    return out;
  };

  let gid = 0;
  const group = (g: RawGroup, depth: number): Group => ({
    id: g.id ?? `group-${++gid}`,
    title: g.title ?? "(untitled)",
    summary: g.summary,
    open: g.open ?? depth === 0,
    groups: (g.groups ?? []).map((c) => group(c, depth + 1)),
    tiles: (g.tiles ?? []).map((t) => tile(t, g.title)).filter((t): t is Tile => !!t),
  });

  const groups = raw.groups.map((g) => group(g, 0));
  for (const t of byId.values()) {
    for (const l of t.links) {
      if (!byId.has(l.to)) problems.push(`${t.title}: link to '${l.to}', which is not a tile`);
    }
  }
  if (raw.version !== 1) problems.push(`version ${raw.version}: this extension reads version 1`);

  return {
    task: raw.task, title: raw.title ?? "(untitled lens)", created: raw.created, agent: raw.agent,
    repos: raw.repos ?? [], extract: raw.extract, groups, byId, problems,
  };
}
