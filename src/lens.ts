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
  lang?: string;
  repos?: string[];
  extract?: string;
  groups: RawGroup[];
  git?: { repo?: string; since?: string; until?: string }[];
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
  /** Language of the prose (extract, summaries, whys); identifiers stay English. */
  lang?: string;
  repos: string[];
  extract?: string;
  groups: Group[];
  /** Where the task's commits start, per repository folder ("" = the base). */
  since: Map<string, string>;
  /** Where the task's commits end (inclusive), per repository: a closed task
   *  on a shared branch, so the next task's commits are not claimed. */
  until: Map<string, string>;
  /** Every tile by id, nested ones included. */
  byId: Map<string, Tile>;
  problems: string[];
}

export function parseRange(r: RawRange | string | unknown): LineSpan | undefined {
  if (r === undefined) return undefined;
  if (typeof r === "string") {
    const m = /^(\d+)(?:-(\d+))?$/.exec(r.trim());
    if (!m) return undefined;
    const start = Number(m[1]);
    if (start < 1) return undefined;   // lines count from 1
    return { start, end: m[2] ? Number(m[2]) : start };
  }
  const o = r as RawRange;
  if (o && typeof o === "object" && Number.isInteger(o.start) && Number.isInteger(o.end) && o.start >= 1) return { start: o.start, end: o.end };
  return undefined;
}

/** JSON or YAML, by the file name: YAML is what agents author (code blocks
 *  need no escaping); JSON keeps working. */
export function readLensText(text: string, file = "lens.json"): unknown {
  const raw: unknown = /\.ya?ml$/i.test(file) ? parseYaml(text) : JSON.parse(text);
  // A YAML alias can point at its own ancestor (`groups: [&g {groups: [*g]}]`):
  // every walk over the lens would recurse forever (third audit, C1).
  const path = new Set<object>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    if (path.has(v)) throw new Error("a YAML alias refers to its own ancestor — a lens is a tree, not a loop");
    path.add(v);
    for (const x of Object.values(v)) walk(x);
    path.delete(v);
  };
  walk(raw);
  return raw;
}

/** Files beside a lens that are not lenses: the pre-commit view's data, the
 *  diagram layout the tab keeps, the agent's record of an opened PR. Taken
 *  for lenses, they failed `check` after his first drag (docs audit, 0.2.1). */
const NOT_LENSES = new Set(["precommit", "layout", "pr"]);

export const isLensFile = (name: string) =>
  /\.(json|ya?ml)$/i.test(name) && !NOT_LENSES.has(name.replace(/\.(json|ya?ml)$/i, "").toLowerCase());

/** Parse and normalise. Throws only when the text is not a lens at all. */
export function parseLens(text: string, file = "lens.json"): Lens {
  const raw = readLensText(text, file) as RawLens;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.groups)) {
    throw new Error("not a lens: no 'groups' array");
  }
  const problems: string[] = [];
  const byId = new Map<string, Tile>();
  let anon = 0;

  // Agents make slips: `links: ok`, `tags: x`, `details: 5`. Each one becomes a
  // problem named after its tile and the field is dropped — never a throw, so
  // one bad field does not hide the other ninety-nine tiles.
  const str = (v: unknown, field: string, owner: string): string | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === "string") return v;
    problems.push(`${owner}: '${field}' should be text, got ${JSON.stringify(v)}${typeof v === "number" ? " — quote it" : ""}`);
    return undefined;
  };
  const list = <T>(v: unknown, field: string, owner: string): T[] => {
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v as T[];
    problems.push(`${owner}: '${field}' should be a list, got ${JSON.stringify(v)}`);
    return [];
  };

  const tile = (t: RawTile, where: string): Tile | undefined => {
    if (!t || typeof t !== "object" || typeof t.title !== "string") {
      problems.push(`${where}: a tile without a title was skipped`);
      return undefined;
    }
    const who = t.title;
    const path = str(t.path, "path", who);
    const symbol = str(t.symbol, "symbol", who);
    const dbt = str(t.dbt, "dbt", who);
    const tid = str(t.id, "id", who);
    const base = tid ?? (path || dbt ? `${path ?? "dbt:" + dbt}${symbol ? "#" + symbol : ""}` : `tile-${++anon}`);
    let id = base;
    for (let n = 2; byId.has(id); n++) id = `${base}~${n}`;
    if (tid && id !== tid) problems.push(`id '${tid}' is used twice; the second is '${id}'`);
    let range = parseRange(t.range);
    if (t.range !== undefined && !range) problems.push(`${who}: range '${JSON.stringify(t.range)}' is not lines (1-based, "12-40")`);
    if (range && range.end < range.start) { problems.push(`${who}: range ends before it starts`); range = undefined; }
    if ((symbol || range) && !path && !dbt) problems.push(`${who}: has a ${symbol ? "symbol" : "range"} but no 'path' or 'dbt'`);
    let status: Status = "context";
    if (t.status !== undefined) {
      if (t.status === "context" || t.status === "proposed" || t.status === "changed") status = t.status;
      else problems.push(`${who}: status '${String(t.status)}' is not context, proposed or changed`);
    }
    let change: Tile["change"];
    if (t.change !== undefined) {
      const c = t.change as Record<string, unknown>;
      const nw = c && typeof c === "object" ? str(c.new, "change.new", who) : undefined;
      if (nw === undefined) problems.push(`${who}: 'change' needs 'new' (text)`);
      else change = { new: nw, old: str(c.old, "change.old", who), why: str(c.why, "change.why", who) };
    }
    if (status === "proposed" && !change) problems.push(`${who}: proposed, but no 'change'`);
    const links = list<unknown>(t.links, "links", who).flatMap((l) => {
      if (typeof l === "string") return [{ to: l }];
      if (l && typeof l === "object" && typeof (l as { to?: unknown }).to === "string") {
        const o = l as { to: string; label?: unknown };
        return [{ to: o.to, label: typeof o.label === "string" ? o.label : undefined }];
      }
      problems.push(`${who}: a link should be a tile id or {to: id}, got ${JSON.stringify(l)}`);
      return [];
    });
    const out: Tile = {
      id,
      title: t.title,
      summary: str(t.summary, "summary", who) ?? "",
      details: str(t.details, "details", who),
      path, symbol, range, dbt, status, change, links,
      tags: list<unknown>(t.tags, "tags", who).map(String),
      tiles: [],
    };
    byId.set(id, out);
    out.tiles = list<RawTile>(t.tiles, "tiles", who).map((c) => tile(c, who)).filter((c): c is Tile => !!c);
    return out;
  };

  let gid = 0;
  const group = (g: RawGroup, depth: number): Group => {
    const title = typeof g?.title === "string" ? g.title : String(g?.title ?? "(untitled)");
    return {
      id: typeof g?.id === "string" ? g.id : `group-${++gid}`,
      title,
      summary: str(g?.summary, "summary", title),
      open: typeof g?.open === "boolean" ? g.open : depth === 0,
      groups: list<RawGroup>(g?.groups, "groups", title).map((c) => group(c, depth + 1)),
      tiles: list<RawTile>(g?.tiles, "tiles", title).map((t) => tile(t, title)).filter((t): t is Tile => !!t),
    };
  };

  const groups = raw.groups.map((g) => group(g, 0));
  for (const t of byId.values()) {
    for (const l of t.links) {
      if (!byId.has(l.to)) problems.push(`${t.title}: link to '${l.to}', which is not a tile`);
    }
  }
  if (raw.version !== 1) problems.push(`version ${raw.version}: this extension reads version 1`);

  return {
    task: typeof raw.task === "string" ? raw.task : undefined, title: typeof raw.title === "string" ? raw.title : "(untitled lens)", created: raw.created, agent: raw.agent,
    lang: typeof raw.lang === "string" && raw.lang.trim() ? raw.lang.trim() : undefined,
    // A string here crashed check (`repos: code`); only names count (third audit, C2).
    repos: list<unknown>(raw.repos, "repos", "lens").filter((r): r is string => typeof r === "string"),
    extract: raw.extract, groups, byId, problems,
    since: new Map(list<{ repo?: string; since?: string }>(raw.git, "git", "lens")
      .filter((g) => g && typeof g.since === "string")
      .map((g) => [typeof g.repo === "string" ? g.repo : "", g.since as string])),
    until: new Map(list<{ repo?: string; until?: string }>(raw.git, "git", "lens")
      .filter((g) => g && typeof g.until === "string" && g.until.trim() !== "")
      .map((g) => [typeof g.repo === "string" ? g.repo : "", (g.until as string).trim()])),
  };
}
