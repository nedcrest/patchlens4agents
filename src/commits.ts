// A commit note: what git cannot know about a commit — why, change by change,
// and which analysis tile each change carries out. Git supplies the rest
// (`note-commit` fills it in). Lives in lens/commits/<short sha>.yaml.
//
// No `vscode` import: shared by the CLI and the extension.

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import { parseUses, type Use } from "./flow";
import type { SymbolChange } from "./git";

export interface NoteChange {
  path: string;
  symbol?: string;
  kind: "added" | "changed" | "removed";
  added: number;
  removed: number;
  /** One sentence the agent writes: what this change is for. */
  why: string;
  /** The analysis tile this change carries out. */
  tile?: string;
  /** Other changes this one uses (calls, reads, imports) — drawn as arrows in
   *  the tab's logical layout. A symbol, `path`, or `path#symbol`. */
  uses?: Use[];
}

export interface CommitNote {
  version: 1;
  commit: string;
  /** Repository folder under the base; "" when the base is the repository. */
  repo: string;
  subject: string;
  /** The commit as a whole, one or two sentences. */
  why: string;
  changes: NoteChange[];
  /** Whys that matched no change on the last rerun — kept, never dropped,
   *  until a change matches them again or the agent deletes them. */
  unmatched?: NoteChange[];
}

export interface ReadNote { file: string; note?: CommitNote; problems: string[] }

/**
 * `commit` is required in a commit note. precommit.yaml is always the staged
 * set, so it passes `commit: "staged"` as the default: an agent that writes the
 * file by hand and leaves the key out must not lose every why in it.
 */
export function parseNote(text: string, defaults: { commit?: string } = {}): { note?: CommitNote; problems: string[] } {
  const problems: string[] = [];
  let raw: Record<string, unknown>;
  try { raw = parseYaml(text) as Record<string, unknown>; } catch (e) { return { problems: [`not YAML: ${(e as Error).message}`] }; }
  if (!raw || typeof raw !== "object") return { problems: ["no 'commit'"] };
  const commit = typeof raw.commit === "string" ? raw.commit : defaults.commit;
  if (commit === undefined) return { problems: ["no 'commit'"] };
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  // A why written as a YAML list or block is still his words: joined, not "" (D1).
  const words = (v: unknown): string => typeof v === "string" ? v
    : Array.isArray(v) ? v.filter((x) => typeof x === "string" || typeof x === "number").join(" ")
    : typeof v === "number" ? String(v) : "";
  const list = (key: string): NoteChange[] => {
    const out: NoteChange[] = [];
    if (raw[key] !== undefined && !Array.isArray(raw[key])) problems.push(`'${key}' should be a list`);
    for (const c of Array.isArray(raw[key]) ? raw[key] as unknown[] : []) {
      const o = c as Record<string, unknown>;
      if (!o || typeof o.path !== "string") { problems.push(`a change without a path: ${JSON.stringify(c)}`); continue; }
      const kind = o.kind === "added" || o.kind === "removed" ? o.kind : "changed";
      out.push({
        path: o.path, symbol: typeof o.symbol === "string" ? o.symbol : undefined, kind,
        added: Number(o.added) || 0, removed: Number(o.removed) || 0,
        why: words(o.why), tile: typeof o.tile === "string" ? o.tile : undefined, uses: parseUses(o.uses),
      });
    }
    return out;
  };
  const changes = list("changes");
  const unmatched = list("unmatched");
  return { note: { version: 1, commit, repo: str(raw.repo), subject: str(raw.subject), why: words(raw.why), changes, ...(unmatched.length ? { unmatched } : {}) }, problems };
}

export async function readNotes(lensDir: string): Promise<ReadNote[]> {
  const dir = path.join(lensDir, "commits");
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const out: ReadNote[] = [];
  for (const n of names.filter((x) => /\.ya?ml$/.test(x)).sort()) {
    const file = path.join(dir, n);
    out.push({ file, ...parseNote(await fs.readFile(file, "utf8")) });
  }
  return out;
}

/**
 * A change's identity, as a hand-written file may spell it: `path#symbol` in
 * one field, a path from the lens base (`<repo>/…`) or with `./`.
 */
export function changeKey(c: { path: string; symbol?: string }, repo: string): string {
  let p = c.path.trim();
  let sym = c.symbol?.trim();
  const hash = p.indexOf("#");
  if (hash >= 0 && !sym) { sym = p.slice(hash + 1); p = p.slice(0, hash); }
  p = p.replace(/^\.\//, "");
  if (repo && p.startsWith(repo + "/")) p = p.slice(repo.length + 1);
  return `${p}#${sym ?? ""}`;
}

/**
 * A note for a commit, from git's changes. When a note exists, its whys and
 * tiles are kept for the changes that are still there (by path + symbol).
 * A why that matches no change now goes to `unmatched` — never dropped.
 */
export function buildNote(commit: string, repo: string, subject: string, changes: SymbolChange[], old?: CommitNote): CommitNote {
  const before = [...(old?.changes ?? []), ...(old?.unmatched ?? [])];
  const kept = new Map<string, NoteChange>();
  // A second entry for the same change (path + symbol) is not dropped: the
  // first with a why is used, the others wait under `unmatched` (D1).
  const spare: NoteChange[] = [];
  const said = (c: NoteChange) => !!(c.why.trim() || c.tile || c.uses?.length);
  for (const c of before) {
    const k = changeKey(c, old?.repo || repo);
    const had = kept.get(k);
    if (!had || (!had.why.trim() && c.why.trim())) { if (had && said(had)) spare.push(had); kept.set(k, c); }
    else if (said(c)) spare.push(c);
  }
  const used = new Set<string>();
  const note: CommitNote = {
    version: 1, commit, repo, subject, why: old?.why ?? "",
    changes: changes.map((c) => {
      const k = changeKey(c, repo);
      const o = kept.get(k);
      if (o) used.add(k);
      return { path: c.path, symbol: c.symbol, kind: c.kind, added: c.added, removed: c.removed, why: o?.why ?? "", tile: o?.tile, uses: o?.uses };
    }),
  };
  const unmatched = [...[...kept].filter(([k, c]) => !used.has(k) && said(c)).map(([, c]) => c), ...spare];
  if (unmatched.length) note.unmatched = unmatched;
  return note;
}

export function noteText(note: CommitNote): string {
  const defined = (c: NoteChange) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined));
  const clean = { ...note, changes: note.changes.map(defined), ...(note.unmatched?.length ? { unmatched: note.unmatched.map(({ path, symbol, why, tile, uses }) => defined({ path, symbol, why, tile, uses } as NoteChange)) } : {}) };
  const unmatchedHelp = note.unmatched?.length ? `# 'unmatched': whys that fit no change here (by path + symbol) — move each onto
# its change, or delete it.
` : "";
  return `# What this commit did and why. Git filled in the changes; write 'why' for the
# commit and for each change, 'tile' when a change carries out an analysis tile,
# and 'uses' when it calls or reads another change here (arrows in the tab).
${unmatchedHelp}${stringify(clean, { lineWidth: 0 })}`;
}

/** Whys still missing: the commit's own and its changes'. */
export function missingWhys(note: CommitNote): string[] {
  const out: string[] = [];
  if (!note.why.trim()) out.push("the commit's 'why'");
  for (const c of note.changes) if (!c.why.trim()) out.push(`${c.path}${c.symbol ? " › " + c.symbol : ""}`);
  return out;
}

/** Drift across every repository of the lens: in precommit.yaml's own repo,
 *  staged vs described; in any other, anything staged at all — he was never
 *  shown it (third audit, G2). "" when nothing drifted. */
export function driftAcross(stagedByRepo: { name: string; staged: { path: string; symbol?: string }[] }[], pre: { repo?: string; changes: { path: string; symbol?: string }[] }): string {
  const parts: string[] = [];
  for (const r of stagedByRepo) {
    if (r.name === (pre.repo ?? "")) { const d = stagedDrift(r.staged, pre.changes); if (d) parts.push(d); }
    else if (r.staged.length) parts.push(`${r.name || "the base repository"} has ${r.staged.length} staged change${r.staged.length === 1 ? "" : "s"} the pre-commit does not describe`);
  }
  return parts.join("; ");
}

/** What is staged vs what the agent described in precommit.yaml, by file and
 *  symbol: "" when they match. He cannot approve what he was not shown. */
export function stagedDrift(staged: { path: string; symbol?: string }[], told: { path: string; symbol?: string }[]): string {
  const key = (c: { path: string; symbol?: string }) => `${c.path}${c.symbol ? " › " + c.symbol : ""}`;
  const now = new Set(staged.map(key)), said = new Set(told.map(key));
  const unseen = [...now].filter((k) => !said.has(k));
  const gone = [...said].filter((k) => !now.has(k));
  return [unseen.length ? `staged but not described: ${unseen.join(", ")}` : "", gone.length ? `described but not staged: ${gone.join(", ")}` : ""]
    .filter(Boolean).join("; ");
}
