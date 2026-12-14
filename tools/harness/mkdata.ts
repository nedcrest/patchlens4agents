// Build what the host would send, from the real lens and the real files.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { parseLens, type Group, type Tile } from "../../src/lens";
import { outline, langOf } from "../../src/resolve/symbols";
import { commitChanges, commitMessage, fileDiffText, lensCommits, reposOf } from "../../src/git";
import { readNotes, missingWhys } from "../../src/commits";
import { renderUnified } from "../../src/diffhtml";
import { judge, readApprovals } from "../../src/approvals";
import { headsOf, pushTarget } from "../../src/git";
import { parseNote } from "../../src/commits";
import MarkdownIt from "markdown-it";
import { lineageTiles, readLineage } from "../../src/lineage";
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
  for (const e of dirs[rel]) { const c = rel ? rel + "/" + e.name : e.name; if (e.dir) list(c); else if (/\.(py|sql|ya?ml|kt|kts|ts|rs|toml)$/.test(e.name)) outs[c] = outline(readFileSync(path.join(base, c), "utf8"), langOf(c)); } };
list("");
(async () => {
  // Commits, their changes with the notes' whys, and each change's diff.
  const notes = await readNotes(path.dirname(lensFile));
  const noteFor = (sha: string) => notes.find((n) => n.note && (sha.startsWith(n.note.commit) || n.note.commit.startsWith(sha)))?.note;
  const commits: any[] = [], commitViews: Record<string, any> = {}, diffs: Record<string, string> = {};
  for (const r of await reposOf(base, lens.repos)) {
    for (const c of await lensCommits(r.dir, lens.task, lens.since.get(r.name))) {
      const n = noteFor(c.sha);
      commits.push({ repo: r.name, sha: c.sha, short: c.short, subject: c.subject, date: c.date, pushed: c.pushed, noted: !!n, missing: n ? missingWhys(n).length : 0 });
      const why = new Map((n?.changes ?? []).map((x) => [`${x.path}#${x.symbol ?? ""}`, x]));
      const changes = (await commitChanges(r.dir, c.sha)).map((ch) => {
        const w = why.get(`${ch.path}#${ch.symbol ?? ""}`);
        const id = `chg:${c.short}:${ch.path}#${ch.symbol ?? ""}`;
        return { id, sha: c.sha, short: c.short, repo: r.name, file: r.name ? `${r.name}/${ch.path}` : ch.path, path: ch.path,
          symbol: ch.symbol, kind: ch.kind, added: ch.added, removed: ch.removed, lines: ch.lines,
          why: w?.why ?? "", tile: w?.tile, tileTitle: w?.tile ? lens.byId.get(w.tile)?.title : undefined, uses: w?.uses };
      });
      for (const ch of changes) diffs[ch.id] = renderUnified(await fileDiffText(r.dir, c.sha, ch.path, 3), ch.lines?.start, ch.lines?.end);
      const msg = await commitMessage(r.dir, c.sha);
      commitViews[c.sha] = { sha: c.sha, short: c.short, repo: r.name, subject: c.subject, why: n?.why ?? "", changes, message: msg.body, trailers: msg.trailers };
    }
  }
  (view as any).commits = commits;
  // The timeline's stages, as the extension computes them.
  const lensDir = path.dirname(lensFile);
  const approvals = await readApprovals(lensDir);
  const heads = await headsOf(base, lens.repos);
  const verdict = (kind: "push" | "pr", needed: boolean) => {
    const v = judge(approvals, kind, heads);
    return v.ok ? { state: "approved", why: v.why } : v.approval ? { state: "stale", why: v.why } : { state: needed ? "waiting" : "none", why: "" };
  };
  const unpushed = commits.filter((c) => !c.pushed);
  const repos = await reposOf(base, lens.repos);
  const tgt = repos.length ? await pushTarget(repos[0].dir) : { branch: "", upstream: "" };
  const stages: any = { push: { ...verdict("push", unpushed.length > 0), target: `${tgt.branch} → ${tgt.upstream}`, commits: unpushed.map((c) => `${c.short} ${c.subject}`) } };
  try {
    const pre = parseNote(readFileSync(path.join(lensDir, "precommit.yaml"), "utf8")).note;
    if (pre?.changes.length) {
      stages.precommit = { changes: pre.changes.length, missing: pre.changes.filter((c) => !c.why).length + (pre.why ? 0 : 1), ...verdict("commit" as any, true) };
      commitViews.staged = { sha: "staged", short: "staged", repo: "", subject: "Staged", why: pre.why, message: [], trailers: [],
        changes: pre.changes.map((c) => ({ id: `chg:staged:${c.path}#${c.symbol ?? ""}`, sha: "staged", short: "staged", repo: "", file: c.path, path: c.path, symbol: c.symbol, kind: c.kind, added: c.added, removed: c.removed, why: c.why, uses: c.uses })) };
    }
  } catch { /* none */ }
  try {
    const pr = readFileSync(path.join(lensDir, "pr.md"), "utf8");
    const [first, ...rest] = pr.split("\n");
    stages.pr = { ...verdict("pr", true), title: first.replace(/^#\s*/, ""), html: new MarkdownIt().render(rest.join("\n")), base: "the default branch" };
  } catch { /* none */ }
  (view as any).stages = stages;
  (view as any).inputs = [];
  (view as any).lineage = await readLineage(base, lineageTiles(lens));
  writeFileSync(out, "window.__DATA__ = " + JSON.stringify({ view, dirs, outs, commitViews, diffs }) + ";");
})();
