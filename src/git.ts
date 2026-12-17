// What git knows about a task's commits: which commits belong to it, what each
// changed, and which named piece of code (function, class, CTE…) each change
// sits in. PatchLens does not scan code; it maps a diff onto the outline of
// the files the diff touches, so a commit can be drawn per symbol.
//
// No `vscode` import: the CLI and the extension share it.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import { langOf, outline, type OutlineNode } from "./resolve/symbols";

const run = promisify(execFile);

/** Every git call PatchLens makes only reads; GIT_OPTIONAL_LOCKS=0 keeps even
 *  those from taking the index lock, so they never make the agent's own
 *  `git add` / `git commit` fail with "index.lock exists". */
const READ_ONLY = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };

async function git(repo: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", repo, "-c", "core.quotePath=false", ...args], { maxBuffer: 64 * 1024 * 1024, env: READ_ONLY });
  return stdout;
}

async function gitOk(repo: string, args: string[]): Promise<string | undefined> {
  try { return await git(repo, args); } catch { return undefined; }
}

export async function isRepo(dir: string): Promise<boolean> {
  return (await gitOk(dir, ["rev-parse", "--is-inside-work-tree"]))?.trim() === "true";
}

/** A Jira-style key at the start of a branch name: `SHOP-1234-split-pull` → `SHOP-1234`. */
export function taskOfBranch(branch: string): string | undefined {
  // `SHOP-1234-x`, `feature/SHOP-77-x`, and a person's prefix in lower case:
  // `alex/shop-5143/cart-split` → SHOP-5143. The key is a segment's start.
  const m = /(?:^|\/)([A-Za-z][A-Za-z0-9]*-\d+)(?=$|[\/_.-])/.exec(branch);
  return m && /[A-Za-z]{2}/.test(m[1]) ? m[1].toUpperCase() : undefined;
}

/** Whether a branch is this task's (case-insensitive key match). */
export function branchOfTask(branch: string | undefined, task: string | undefined): boolean {
  return !!branch && !!task && taskOfBranch(branch) === task.toUpperCase();
}

export async function currentBranch(repo: string): Promise<string | undefined> {
  return (await gitOk(repo, ["branch", "--show-current"]))?.trim() || undefined;
}

export interface CommitInfo { sha: string; short: string; date: string; subject: string; pushed: boolean; /** Committer time, ISO, to the second. */ time?: string }

export const DEFAULT_BRANCHES = ["origin/HEAD", "origin/main", "origin/master", "origin/develop", "main", "master", "develop"];

/** Where this branch left the default branch; undefined when none is found,
 *  or when this branch is the default branch itself. */
export async function defaultBase(repo: string): Promise<string | undefined> {
  const current = await currentBranch(repo);
  for (const m of DEFAULT_BRANCHES) {
    if (m === current || m === `origin/${current}`) continue;
    const base = (await gitOk(repo, ["merge-base", "HEAD", m]))?.trim();
    if (base) return base;
  }
  return undefined;
}

/**
 * The branch's copy on a remote when no upstream is set — `git push origin
 * HEAD` without `-u` leaves none, and every commit then read as unpushed
 * forever (fifth audit, F2). origin first, then any remote that has it.
 */
export async function remoteCopy(repo: string): Promise<string | undefined> {
  const branch = await currentBranch(repo);
  if (!branch) return undefined;
  const remotes = ((await gitOk(repo, ["remote"])) ?? "").split("\n").filter(Boolean).sort((a, b) => (a === "origin" ? -1 : b === "origin" ? 1 : 0));
  for (const r of remotes) {
    if (await gitOk(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/${r}/${branch}`])) return `${r}/${branch}`;
  }
  return undefined;
}

/**
 * The task's commits in one repository, oldest first. From `since` (exclusive)
 * when given, to `until` (inclusive) when given, else to HEAD; otherwise the commits on this branch that its upstream does not
 * have; with no upstream, those not on the default branch. `pushed` says
 * whether the upstream already has it.
 */
export async function taskCommits(repo: string, since?: string, until?: string): Promise<CommitInfo[]> {
  const upstream = (await gitOk(repo, ["rev-parse", "--abbrev-ref", "@{u}"]))?.trim() || await remoteCopy(repo);
  let from = since;
  if (!from) {
    // Where this branch left the default branch — not its upstream: once a
    // task branch is pushed, its upstream is its own remote copy, and every
    // task commit vanished from the list (sandbox, after the first push).
    // The upstream only says which commits are pushed. On the default branch
    // itself the range is empty, never "all history".
    from = await defaultBase(repo);
    // No default branch found: no task commits, never all history (a
    // `develop`-only repository listed every commit it ever had).
    if (!from) return [];
  }
  const range = `${from}..${until ?? "HEAD"}`;
  const out = await gitOk(repo, ["log", "--reverse", "--format=%H%x09%h%x09%cs%x09%cI%x09%s", range]);
  if (!out) return [];
  const unpushed = upstream ? new Set((await gitOk(repo, ["rev-list", `${upstream}..HEAD`]))?.split("\n").filter(Boolean)) : undefined;
  return out.split("\n").filter(Boolean).map((l) => {
    const [sha, short, date, time, ...rest] = l.split("\t");
    const subject = rest.join("\t");
    return { sha, short, date, time, subject, pushed: unpushed ? !unpushed.has(sha) : false };
  });
}

/**
 * The commits of a lens's task in one repository — or none, when nothing says
 * which commits are the task's. Unpushed commits on a default branch are not
 * a task (Omnix pushes in blocks: 70 of them showed on a read-only lens), so
 * commits belong to the task only when the lens names where they start
 * (`git: [{since}]`) or the branch is named after the task (`OMX-37-…`).
 */
export async function lensCommits(repo: string, task: string | undefined, since: string | undefined, until?: string): Promise<CommitInfo[]> {
  if (since) return taskCommits(repo, since, until);
  const branch = await currentBranch(repo);
  if (!task || !branch || taskOfBranch(branch) !== task.toUpperCase()) return [];
  return taskCommits(repo, undefined, until);
}

// ─────────────────────────────── diffs ───────────────────────────────

export interface Hunk { oldStart: number; oldLines: number; newStart: number; newLines: number }

export interface FileDiff {
  status: "added" | "deleted" | "modified" | "renamed";
  oldPath?: string;
  newPath?: string;
  hunks: Hunk[];
  binary?: boolean;
}

/** `git show -U0` of one commit, parsed: files and their hunks (1-based lines). */
export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let cur: FileDiff | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      // "a/P b/P": without a rename both halves are the same path, so split it
      // in the middle — a path containing " b/" fooled a regex. Renames, adds
      // and deletes are corrected by the lines below.
      const rest = line.slice("diff --git ".length);
      const half = (rest.length - 1) / 2;
      const same = Number.isInteger(half) && rest.slice(0, half).slice(2) === rest.slice(half + 1).slice(2) ? rest.slice(2, half) : undefined;
      const m = same === undefined ? /^a\/(.*) b\/(.*)$/.exec(rest) : undefined;
      cur = { status: "modified", oldPath: same ?? m?.[1], newPath: same ?? m?.[2], hunks: [] };
      files.push(cur);
    } else if (!cur) continue;
    // Only in the header: in a -U0 hunk, a removed line "-- a/x" reads "--- a/x".
    // Git ends these with a tab when the path has a space.
    else if (!cur.hunks.length && line.startsWith("--- a/")) cur.oldPath = line.slice(6).replace(/\t$/, "");
    else if (!cur.hunks.length && line.startsWith("+++ b/")) cur.newPath = line.slice(6).replace(/\t$/, "");
    else if (line.startsWith("Binary files ")) cur.binary = true;
    else if (line.startsWith("new file mode")) { cur.status = "added"; cur.oldPath = undefined; }
    else if (line.startsWith("deleted file mode")) { cur.status = "deleted"; cur.newPath = undefined; }
    else if (line.startsWith("rename from ")) { cur.status = "renamed"; cur.oldPath = line.slice(12); }
    else if (line.startsWith("rename to ")) cur.newPath = line.slice(10);
    else if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m) cur.hunks.push({ oldStart: +m[1], oldLines: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newLines: m[4] === undefined ? 1 : +m[4] });
    }
  }
  return files;
}

export interface SymbolChange {
  path: string;
  /** Dotted outline name; undefined for changes outside any named block, or a whole-file add/delete. */
  symbol?: string;
  kind: "added" | "changed" | "removed";
  added: number;
  removed: number;
  /** 1-based lines in the commit's version (or the parent's, when removed). */
  lines?: { start: number; end: number };
  /** A rename or move: the path it had before. */
  from?: string;
}

/** The innermost outline node containing lines [a, b] (1-based), with its dotted name. */
function innermost(nodes: OutlineNode[], a: number, b: number, prefix = ""): { name: string; node: OutlineNode } | undefined {
  for (const n of nodes) {
    if (n.start + 1 <= a && b <= n.end + 1) {
      const name = prefix ? `${prefix}.${n.name}` : n.name;
      return innermost(n.children, a, b, name) ?? { name, node: n };
    }
  }
  return undefined;
}

function names(nodes: OutlineNode[], prefix = "", out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    const name = prefix ? `${prefix}.${n.name}` : n.name;
    out.add(name);
    names(n.children, name, out);
  }
  return out;
}

/**
 * What a commit changed, per symbol: each hunk is placed in the innermost
 * named block of the file — on the commit's side for added or changed lines,
 * on the parent's side for lines only removed. A symbol is "added" when the
 * parent's outline does not have it, "removed" when the commit's does not.
 */
export async function commitChanges(repo: string, sha: string): Promise<SymbolChange[]> {
  // A merge is shown against its first parent — the combined diff (--cc) has
  // another format, and the note of a merge had no changes at all.
  const diff = parseDiff(await git(repo, ["show", "--format=", "-U0", "--no-color", "--find-renames", "--no-ext-diff", "--diff-merges=first-parent", "--end-of-options", sha]));
  const parent = (await gitOk(repo, ["rev-parse", `${sha}^`]))?.trim();
  return changesOf(repo, diff, (p) => `${sha}:${p}`, parent ? (p) => `${parent}:${p}` : undefined);
}

/** What is staged for the next commit, per symbol (for the pre-commit hook). */
export async function stagedChanges(repo: string): Promise<SymbolChange[]> {
  const diff = parseDiff(await git(repo, ["diff", "--cached", "-U0", "--no-color", "--find-renames", "--no-ext-diff"]));
  const head = (await gitOk(repo, ["rev-parse", "HEAD"]))?.trim();
  return changesOf(repo, diff, (p) => `:${p}`, head ? (p) => `${head}:${p}` : undefined);
}

/** Changes per symbol from a parsed diff; `newRef`/`oldRef` name a file's two versions for `git show`. */
async function changesOf(repo: string, diff: FileDiff[], newRef: (p: string) => string, oldRef?: (p: string) => string): Promise<SymbolChange[]> {
  const out: SymbolChange[] = [];
  for (const f of diff) {
    const p = (f.newPath ?? f.oldPath)!;
    if (f.status === "added" || f.status === "deleted") {
      const n = f.hunks.reduce((s, h) => s + (f.status === "added" ? h.newLines : h.oldLines), 0);
      out.push({ path: p, kind: f.status === "added" ? "added" : "removed", added: f.status === "added" ? n : 0, removed: f.status === "deleted" ? n : 0 });
      continue;
    }
    // Nothing to place per symbol — a binary file, a pure rename or move, a
    // mode change: the file itself is the change, so it is not lost.
    if (f.binary || !f.hunks.length) {
      out.push({ path: p, kind: "changed", added: 0, removed: 0, ...(f.status === "renamed" && f.oldPath ? { from: f.oldPath } : {}) });
      continue;
    }
    const newText = (await gitOk(repo, ["show", newRef(f.newPath!)])) ?? "";
    const oldText = oldRef && f.oldPath ? (await gitOk(repo, ["show", oldRef(f.oldPath)])) ?? "" : "";
    const lang = langOf(p);
    const newOutline = outline(newText, lang);
    const oldOutline = outline(oldText, lang);
    const newNames = names(newOutline), oldNames = names(oldOutline);
    const bySymbol = new Map<string, SymbolChange>();
    const newLines = newText.split(/\r?\n/), oldLines = oldText.split(/\r?\n/);
    // Line by line: a hunk can mix a removed function with an added one next
    // to it, and carries blank separator lines that belong to neither. Each
    // non-blank added line goes to the innermost symbol on the commit's side,
    // each removed one to the innermost symbol on the parent's side.
    const count = (side: "new" | "old", line: number) => {
      const text = (side === "new" ? newLines : oldLines)[line - 1] ?? "";
      if (!text.trim()) return;
      const hit = innermost(side === "new" ? newOutline : oldOutline, line, line);
      const key = hit?.name ?? "";
      let c = bySymbol.get(key);
      if (!c) {
        const kind = !hit ? "changed" : !oldNames.has(hit.name) ? "added" : !newNames.has(hit.name) ? "removed" : "changed";
        c = { path: p, symbol: hit?.name, kind, added: 0, removed: 0,
          lines: hit ? { start: hit.node.start + 1, end: hit.node.end + 1 } : undefined };
        bySymbol.set(key, c);
      }
      if (side === "new") c.added++; else c.removed++;
    };
    for (const h of f.hunks) {
      for (let l = h.newStart; l < h.newStart + h.newLines; l++) count("new", l);
      for (let l = h.oldStart; l < h.oldStart + h.oldLines; l++) count("old", l);
    }
    // Only blank lines changed: still a change of the file.
    if (!bySymbol.size) out.push({ path: p, kind: "changed", added: 0, removed: 0 });
    out.push(...bySymbol.values());
  }
  return out;
}

export interface CommitMessage {
  /** Paragraphs of the body, each one line again (git wraps them at ~72). */
  body: string[];
  /** `Key: value` lines at the end: Co-Authored-By, Signed-off-by, … */
  trailers: string[];
}

/** A commit's message after its subject, as paragraphs, trailers apart. */
export async function commitMessage(repo: string, sha: string): Promise<CommitMessage> {
  const text = (await gitOk(repo, ["log", "-1", "--format=%b", sha])) ?? "";
  const paras = text.replace(/\r/g, "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const trailers: string[] = [];
  const last = paras[paras.length - 1];
  if (last && last.split("\n").every((l) => /^[A-Za-z][\w-]*: /.test(l))) trailers.push(...paras.pop()!.split("\n"));
  // A paragraph is unwrapped; a list (lines starting "- " or "* ") keeps its lines.
  const body = paras.map((p) => (/^\s*[-*] /m.test(p) ? p : p.replace(/\n/g, " ")));
  return { body, trailers };
}

/** The unified diff of one file in a commit — or of what is staged, for
 *  sha "staged" — with a little context, for drawing. */
export async function fileDiffText(repo: string, sha: string, file: string, context = 3): Promise<string> {
  const args = sha === "staged"
    ? ["diff", "--cached", `-U${context}`, "--no-color", "--no-ext-diff", "--", file]
    : ["show", "--format=", `-U${context}`, "--no-color", "--no-ext-diff", "--end-of-options", sha, "--", file];
  return (await gitOk(repo, args)) ?? "";
}

/**
 * The lines of a file-level change — the hunks of a commit (or the staging)
 * outside every named block of the file as it is now — 1-based, so "Open in
 * editor" on such a card shows them: it had no symbol and no lines, and
 * opened the file unmarked (his report, 2026-12-17).
 */
export async function looseLines(repo: string, sha: string, file: string, text: string): Promise<{ start: number; end: number }[]> {
  const diff = parseDiff(await fileDiffText(repo, sha, file, 0))[0];
  if (!diff) return [];
  const nodes = outline(text, langOf(file));
  const last = Math.max(1, text.split(/\r?\n/).length);
  return diff.hunks
    .map((h) => ({ start: Math.min(last, Math.max(1, h.newStart)), end: Math.min(last, Math.max(1, h.newStart + Math.max(1, h.newLines) - 1)) }))
    .filter((r) => !innermost(nodes, r.start, r.end));
}

/** The HEAD of a repository with no commit yet. */
export const UNBORN = "unborn";

/** Each task repository's HEAD: what an approval names and is judged against. */
export async function headsOf(base: string, repos: string[]): Promise<Record<string, string>> {
  const heads: Record<string, string> = {};
  for (const r of await reposOf(base, repos)) {
    // A fresh repository has no HEAD yet: it is still judged ("unborn"), or
    // its first commit could never be approved (third audit, G3).
    heads[r.name] = (await gitOk(r.dir, ["rev-parse", "--verify", "-q", "HEAD"]))?.trim() || UNBORN;
  }
  return heads;
}

/** Each task repository's staged tree (git write-tree): what an approval of a commit names. */
export async function indexOf(base: string, repos: string[]): Promise<Record<string, string>> {
  // A hash of `git ls-files -s` (every staged path, mode and blob), not
  // `git write-tree`: that one takes the index lock and writes objects — on
  // every render and every second of `wait` — and the agent's git add failed.
  const out: Record<string, string> = {};
  for (const r of await reposOf(base, repos)) {
    const listing = await gitOk(r.dir, ["ls-files", "-s"]);
    if (listing !== undefined) out[r.name] = createHash("sha1").update(listing).digest("hex");
  }
  return out;
}

/** Where a push goes: the branch and its upstream (or "origin/<branch>" to be). */
export async function pushTarget(repo: string): Promise<{ branch: string; upstream: string }> {
  const branch = (await currentBranch(repo)) ?? "HEAD";
  const up = (await gitOk(repo, ["rev-parse", "--abbrev-ref", "@{u}"]))?.trim();
  if (up) return { branch, upstream: up };
  // Pushed once without -u: it is there, only not tracked (fifth audit, F2).
  const copy = await remoteCopy(repo);
  if (copy) return { branch, upstream: `${copy} (no upstream set)` };
  // No upstream yet: name the remote it would go to — or say there is none,
  // rather than invent "origin".
  const remotes = ((await gitOk(repo, ["remote"])) ?? "").split("\n").filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  return { branch, upstream: remote ? `${remote}/${branch} (new branch there)` : "no remote yet — nowhere to push" };
}

/**
 * True when none of these repositories has a remote: a local-only project,
 * where "Before push" could never be reached (idea 36). False for no
 * repositories at all — that is a different problem, named elsewhere.
 */
export async function localOnly(repos: { dir: string }[]): Promise<boolean> {
  if (!repos.length) return false;
  for (const r of repos) if (((await gitOk(r.dir, ["remote"])) ?? "").trim()) return false;
  return true;
}

/** The repositories a lens covers: the base itself, or the git folders right under it. */
export async function reposOf(base: string, named: string[] = []): Promise<{ name: string; dir: string }[]> {
  // The base is a repository, or a folder inside one (.analysis in a
  // subfolder). Compared on real paths: through a symlinked base,
  // --show-toplevel gives the real path, and no repository was found at all —
  // which made every old approval valid.
  const top = (await gitOk(base, ["rev-parse", "--show-toplevel"]))?.trim();
  if (top) {
    const real = (p: string) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
    const t = real(top), b = real(base);
    if (b === t || b.startsWith(t + path.sep)) {
      // Repositories named in repos: under a base that is itself one (nested
      // repos, submodules) are judged too, not silently ignored (G1).
      const out = [{ name: "", dir: base }];
      for (const n of named) if (n && await isRepo(path.join(base, n)) && real(path.join(base, n)) !== t) out.push({ name: n, dir: path.join(base, n) });
      return out;
    }
  }
  const out: { name: string; dir: string }[] = [];
  for (const n of named) {
    const dir = path.join(base, n);
    if (await isRepo(dir)) out.push({ name: n, dir });
  }
  return out;
}
