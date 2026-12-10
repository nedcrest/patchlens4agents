// Build what the host would send, from the real lens and the real files.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { parseLens, type Group, type Tile } from "../../src/lens";
import { outline, langOf } from "../../src/resolve/symbols";
const lensFile = process.argv[2], out = process.argv[3];
const base = path.resolve(path.dirname(lensFile), "../../..");
const lens = parseLens(readFileSync(lensFile, "utf8"), lensFile);
const vt = (t: Tile): any => ({ id: t.id, title: t.title, summary: t.summary, details: t.details, where: t.path ? t.path + (t.symbol ? " › " + t.symbol : "") : undefined,
  status: t.status, hasCode: !!t.path, change: t.change ? { why: t.change.why, diff: "<div class=diff>diff</div>" } : undefined,
  links: t.links.map((l) => ({ ...l, title: lens.byId.get(l.to)?.title ?? l.to })), tags: t.tags, tiles: t.tiles.map(vt) });
const vg = (g: Group): any => ({ id: g.id, title: g.title, summary: g.summary, open: g.open, groups: g.groups.map(vg), tiles: g.tiles.map(vt) });
const touched: any[] = [];
const visit = (t: Tile, gi: number) => { if (t.path) touched.push({ id: t.id, file: t.path, symbol: t.symbol, group: gi, status: t.status, title: t.title }); t.tiles.forEach((c) => visit(c, gi)); };
const walk = (g: Group, gi: number) => { g.tiles.forEach((t) => visit(t, gi)); g.groups.forEach((c) => walk(c, gi)); };
lens.groups.forEach((g, i) => walk(g, i));
const view = { title: lens.title, task: lens.task, created: lens.created, agent: lens.agent, repos: lens.repos, extract: "<p>" + lens.extract + "</p>",
  groups: lens.groups.map(vg), problems: lens.problems, file: lensFile, tileCount: lens.byId.size, baseName: path.basename(base), touched, groupTitles: lens.groups.map((g) => g.title) };
const dirs: Record<string, any> = {}, outs: Record<string, any> = {};
const SKIP = new Set(["node_modules", "__pycache__", "dist", "build", "target", "venv"]);
const list = (rel: string) => { const abs = path.join(base, rel); dirs[rel] = readdirSync(abs).filter((n) => !n.startsWith(".")).map((n) => ({ name: n, dir: statSync(path.join(abs, n)).isDirectory() }))
  .filter((e) => !(e.dir && SKIP.has(e.name))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  for (const e of dirs[rel]) { const c = rel ? rel + "/" + e.name : e.name; if (e.dir) list(c); else if (/\.(py|sql|ya?ml|kt)$/.test(e.name)) outs[c] = outline(readFileSync(path.join(base, c), "utf8"), langOf(c)); } };
list("");
writeFileSync(out, "window.__DATA__ = " + JSON.stringify({ view, dirs, outs }) + ";");
