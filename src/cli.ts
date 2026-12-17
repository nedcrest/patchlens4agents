// patchlens — the command line for agents that write lenses.
//
//   patchlens check [lens]                 schema, every symbol, every link
//   patchlens where <TASK-ID> [slug]       where this task's lens lives
//   patchlens init  <TASK-ID> <slug> [--title …] [--agent …] [--lang …]
//
// The point of `check` is that an agent can verify its own lens without a
// human or a VS Code window: which lines each tile resolves to, by which
// means, and the closest names when a symbol is wrong. It uses the same
// resolver as the extension, so "check passed" means "the tab will find it" —
// except that a CLI has no language server, so it parses.
//
// Output is for an agent to read: problems first, one line per item, no colour
// unless the output is a terminal.

import { configFile, makeAnalysis, PLACES, placeFor, readPlace, writePlace, type Place } from "./place";
import { BUILD } from "./build";
import { dbtFile, dbtModels } from "./resolve/dbt";
import { lineageTiles, readLineage, type Lineage } from "./lineage";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { promisify } from "node:util";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import Ajv from "ajv";
import schema from "../schema/lens.schema.json";
import { isLensFile, parseLens, readLensText, type Lens, type Tile } from "./lens";
import { judge, readApprovals, textHash, type Verdict } from "./approvals";
import { validLang } from "./lang";
import { hisTurns, readInputs, updateInput, type Input } from "./inputs";
import { buildNote, changeKey, driftAcross, missingWhys, noteText, parseNote, readNotes, type CommitNote } from "./commits";
import { flowLayout } from "./flow";
import { commitChanges, commitMessage, currentBranch, DEFAULT_BRANCHES, defaultBase, headsOf, indexOf, lensCommits, localOnly, pushTarget, reposOf, stagedChanges, taskOfBranch, branchOfTask } from "./git";
import { openPr, recordPr } from "./prstate";
import { baseOfLens } from "./resolve/paths";
import { resolveInText, tileFile } from "./resolve/resolve";

const tty = process.stdout.isTTY;
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint("31"), green = paint("32"), yellow = paint("33"), dim = paint("2");

const USAGE = `patchlens — write and check lenses (PatchLens for Agents)

  patchlens check [lens]                   check a lens file, or the lens/ folder it is in
                                           (default: lens/ in the current folder)
  patchlens where <TASK-ID> [slug]         print the task's lens folder (existing, or where a new one goes)
  patchlens init  <TASK-ID> <slug>         create <.analysis>/<TASK-ID>-<slug>/lens/analysis.yaml
        [--title "…"] [--agent "…"]       [--lang uk]: the language of the lens's prose
                                           (default: git config patchlens.lang, else English)

  patchlens precommit                      write lens/precommit.yaml from what is staged (per symbol); you write
                                           the whys before committing; note-commit carries them into the note
  patchlens status [--json]                where the task stands and the one command to run next: comments owed an
                                           answer, the pre-commit, every approval, notes, the PR (read this first)
  patchlens why <path[#symbol]> "…" [--tile <id>]   write one why into precommit.yaml, quoted right —
  patchlens why --commit "…"                  safer than editing the YAML by hand (a ': ' in a why breaks it);
                                           a why that starts with "--" goes after a bare --, flags before it
  patchlens uses <path[#symbol]> <what it uses> [--label reads]   add an arrow of the logical layout
  patchlens commits                        the task's commits and which have a note (✓), miss whys (⚠) or none (✗)
  patchlens note-commit [rev]              write lens/commits/<sha>.yaml for a commit (default HEAD): git fills
                                           the changes per symbol, you write the whys; rerun keeps them
  patchlens wait --for commit|push|pr [--timeout 30m] [--json]
                                           block until he approves that stage, rejects it or comments
                                           (exit 0 approved, 4 comment or reply, 6 rejected — with his
                                           reason, 3 timed out, 5 push with no remote: nothing to push,
                                           2 no lens, or a precommit.yaml that does not read);
                                           run it in the background — it is a wake-up,
                                           not an approval: check with 'approved' after
  patchlens inputs [--all] [--json]        his comments in the lens (open ones); read them before each step
  patchlens inputs reply <id> "…"          answer a comment (marked seen); his reply opens it again and wakes wait
  patchlens inputs seen|done <id> [--reply "…"]   mark one read, or settled, with the answer he will read under it
  patchlens pr-draft [--force]             write lens/pr.md from the lens and the notes: the PR text he will approve
  patchlens pr-opened <url>                record that you opened the PR: the tab shows it as open on the remote,
                                           not as an outdated approval (gh, when installed, is asked too)
  patchlens approved commit|push|pr [--json]  whether he approved, in the lens, exactly what is there now (exit 0):
                                           the staged changes and whys / the HEADs / the PR text. Exit 1 not
                                           approved yet, 6 he rejected it, 7 stale (changed since his approval),
                                           5 push with no remote. There is no 'approve' command: only he approves
  patchlens place [repo | beside]          where a new .analysis goes when there is none up from here: in the
                                           repository (hidden from git) or one folder above it; init creates it
  patchlens --version                      the build (a hash of the source); the tab's approvals record theirs
  patchlens hooks install | uninstall      git hooks in this repository that remind (staged changes vs the lens,
                                           commits without a note, whys owed before a push) and never block

  --root <dir>    the .analysis folder to use (default: the nearest one up from here)
  --lens <dir>    the task folder (default: the branch name SHOP-1234-… in .analysis, else git config patchlens.lens)

Exit codes: check and commits — 0 clean, 1 problems found; approved and wait — as on their lines above;
every command — 2 for a usage error or no lens found.`;

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) { console.error(parsed.error); return 2; }
  const args = parsed;
  if (args.version || args._[0] === "version") { console.log(`patchlens ${BUILD}`); return 0; }
  switch (args._[0]) {
    case "check": return check(args._[1] ?? (typeof args.lens === "string" ? args.lens : undefined));
    case "where": return where(args);
    case "place": return placeCmd(args);
    case "init": return init(args);
    case "commits": return commits(args);
    case "note-commit": return noteCommit(args);
    case "precommit": return precommit(args);
    case "approved": return approved(args);
    case "pr-draft": return prDraft(args);
    case "pr-opened": return prOpened(args);
    case "status": return status(args);
    case "why": return whyCmd(args);
    case "uses": return usesCmd(args);
    case "inputs": return inputsCmd(args);
    case "wait": return waitCmd(args);
    case "hooks": return hooksCmd(args);
    case "hook": return hook(args);
    case undefined: case "help": case "--help": case "-h":
      console.log(USAGE);
      return args._[0] ? 0 : 2;
    default:
      console.error(`unknown command '${args._[0]}'\n\n${USAGE}`);
      return 2;
  }
}

interface Args { _: string[]; [k: string]: string | string[] | undefined }

/** Flags that take a value: the next word is it, whatever it looks like — an
 *  empty string or a reply that starts with "--" is still his text, never
 *  "true" (fourth audit, P1). The rest are switches. `--flag=value` works too. */
const VALUE_FLAGS = new Set(["lang", "reply", "lens", "root", "title", "agent", "timeout", "for", "commit", "tile", "label"]);

function parseArgs(argv: string[]): Args | { error: string } {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // After a bare "--" every word is text, even one that starts with "--":
    // patchlens why m.py#a -- "--json is new here".
    if (a === "--") { out._.push(...argv.slice(i + 1)); break; }
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (eq > 0) out[name] = a.slice(eq + 1);
    else if (VALUE_FLAGS.has(name)) {
      // `--commit -- "--json is new"`: the value is the word after the bare
      // "--", never "--" itself (fifth audit, F1).
      if (argv[i + 1] === "--") {
        if (i + 2 >= argv.length) return { error: `--${name} needs a value: --${name} "…"` };
        out[name] = argv[i + 2];
        i += 2;
        continue;
      }
      if (i + 1 >= argv.length) return { error: `--${name} needs a value: --${name} "…"` };
      out[name] = argv[++i];
    } else out[name] = "true";
  }
  return out;
}

/** The current folder as the shell sees it: through symlinks, not resolved.
 *  His `.analysis` folders are symlinks into a notes repository. */
function logicalCwd(): string {
  const pwd = process.env.PWD;
  try {
    if (pwd && statSync(pwd).ino === statSync(process.cwd()).ino) return pwd;
  } catch { /* fall through */ }
  return process.cwd();
}

function isDirSync(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

// ─────────────────────────────── check ───────────────────────────────

async function findLensFiles(arg: string | undefined): Promise<string[]> {
  const target = path.resolve(logicalCwd(), arg ?? "lens");
  const st = await fs.stat(target).catch(() => undefined);
  if (!st) throw new Error(`no such file or folder: ${target}`);
  if (st.isFile()) return [target];
  const dir = existsSync(path.join(target, "lens")) ? path.join(target, "lens") : target;
  const files = (await fs.readdir(dir)).filter(isLensFile).map((f) => path.join(dir, f));
  if (!files.length) throw new Error(`no lens files (.yaml, .json) in ${dir}`);
  return files;
}

async function check(arg: string | undefined): Promise<number> {
  let files: string[];
  try { files = await findLensFiles(arg); } catch (e) { console.error((e as Error).message); return 2; }
  let bad = 0;
  for (const f of files) bad += await checkOne(f);
  return bad ? 1 : 0;
}

/** Returns the number of problems found. */
async function checkOne(file: string): Promise<number> {
  const base = baseOfLens(file);
  const text = await fs.readFile(file, "utf8");
  const lines: string[] = [];
  const problems: string[] = [];
  const warnings: string[] = [];

  // 1. Schema.
  let raw: unknown;
  try {
    raw = readLensText(text, file);
  } catch (e) {
    console.log(`${red("✗")} ${file}\n  cannot be read: ${(e as Error).message}`);
    return 1;
  }
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  if (!validate(raw)) {
    for (const err of validate.errors ?? []) {
      const extra = err.params && "additionalProperty" in err.params ? ` '${(err.params as { additionalProperty: string }).additionalProperty}'` : "";
      problems.push(`schema ${err.instancePath || "/"}: ${err.message}${extra}`);
    }
  }

  // 2. Normalisation problems (duplicate ids, broken links, …).
  let lens: Lens;
  try {
    lens = parseLens(text, file);
  } catch (e) {
    console.log(`${red("✗")} ${file}\n  not a lens: ${(e as Error).message}`);
    return 1;
  }
  problems.push(...lens.problems);

  // 3. Every tile that names code.
  let ok = 0;
  const twice = new Set<string>();
  for (const t of lens.byId.values()) {
    // A model name that exists twice: the lens draws one of them, silently otherwise.
    if (t.dbt && !twice.has(t.dbt)) {
      const models = await dbtModels(base, t.dbt);
      if (models.length > 1) {
        twice.add(t.dbt);
        const rel = models.map((f) => path.relative(base, f));
        warnings.push(`dbt '${t.dbt}' is the name of ${models.length} models: ${rel.join(", ")} — the lens shows ${rel[0]}; write 'path:' with the one you mean`);
      }
    }
    const r = await resolveTile(t, base);
    if (r.warning) warnings.push(r.warning);
    if (r.problem) problems.push(r.problem);
    else if (r.line) { ok++; lines.push(r.line); }
    warnings.push(...style(t));
  }

  // 4. Repositories: with none found, no approval can ever pass (the audit, 2026-12-14).
  let noRepo: string | undefined;
  if (!(await reposOf(base, lens.repos)).length) {
    const under = (await fs.readdir(base, { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory() && existsSync(path.join(base, e.name, ".git"))).map((e) => e.name);
    noRepo = (lens.repos.length
      ? `no git repository found: 'repos: [${lens.repos.join(", ")}]' names none under ${base} — approvals, commits and the PR draft will not work`
      : `no git repository found: ${base} is not one, and the lens has no 'repos:' — approvals, commits and the PR draft will not work. ` +
        (under.length ? `List the task's repositories: repos: [${under.slice(0, 4).join(", ")}${under.length > 4 ? ", …" : ""}]` : "Add 'repos: [<folder>, …]' with the task's repositories"));
    // A read-only lens never commits: then it is a note, not a warning.
    const lensDir = path.dirname(file);
    const gitWork = lens.repos.length > 0 || lens.since.size > 0 || ["precommit.yaml", "commits", "approvals.jsonl", "pr.md"].some((f) => existsSync(path.join(lensDir, f)));
    if (gitWork) warnings.push(noRepo);
  }

  // A since/until that is not a commit silently empties the task's commits.
  for (const r of await reposOf(base, lens.repos)) {
    for (const [field, map] of [["since", lens.since], ["until", lens.until]] as const) {
      const rev = map.get(r.name);
      if (!rev) continue;
      const ok = await promisify(execFile)("git", ["-C", r.dir, "rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).then(() => true, () => false);
      if (!ok) problems.push(`git ${field} '${rev}'${r.name ? ` in ${r.name}` : ""}: not a commit in that repository`);
    }
  }

  const notes = await checkNotes(path.dirname(file), lens);
  problems.push(...notes.problems);
  warnings.push(...notes.warnings);

  // 4. The dbt lineage the tab will draw: the agent reads it to see the graph matches what it found.
  const lin = await readLineage(base, lineageTiles(lens)).catch(() => undefined);

  const groups = lens.groups.length;
  console.log(`${problems.length ? red("✗") : green("✓")} ${file}`);
  console.log(dim(`  base ${base} · ${lens.byId.size} tiles · ${groups} groups${notes.count ? ` · ${notes.count} commit note${notes.count === 1 ? "" : "s"}` : ""}`));
  for (const p of problems) console.log(`  ${red("✗")} ${p}`);
  for (const w of warnings) console.log(`  ${yellow("⚠")} ${w}`);
  for (const l of lines) console.log(`  ${green("✓")} ${l}`);
  if (lin) console.log(lineageReport(lin));
  if (noRepo && !warnings.includes(noRepo)) console.log(dim(`  note: ${noRepo}`));
  console.log(`  ${ok} resolved, ${problems.length} problem${problems.length === 1 ? "" : "s"}, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}`);
  return problems.length;
}

async function resolveTile(t: Tile, base: string): Promise<{ line?: string; problem?: string; warning?: string }> {
  if (!t.path && !t.dbt) return {};
  const at = await tileFile(base, t);
  if ("problem" in at) return { problem: at.problem };
  let text: string;
  try { text = await fs.readFile(at.file, "utf8"); } catch {
    const hint = t.status === "proposed" ? " — a new file? drop `path`, name it in the title, put the code in `change.new`" : "";
    return { problem: `${at.shown}: file not found (${at.file})${hint}` };
  }
  const r = resolveInText(text, at, t);
  if (r.problem) return { problem: r.problem, warning: r.warning };
  const where = `${at.shown}${t.symbol ? " › " + t.symbol : ""}`;
  const lines = text.split(/\r?\n/);
  if (!r.block) return { warning: r.warning, line: `${"whole".padEnd(9)} ${where}  ${dim(`(${lines.length} lines)`)}` };
  const first = lines[r.block.start].trim().slice(0, 48);
  const last = lines[r.block.end].trim().slice(0, 32);
  const span = `${r.block.start + 1}-${r.block.end + 1}`.padEnd(9);
  const tail = r.block.end > r.block.start ? "  …  " + last : "";
  return { warning: r.warning, line: `${span} ${where}${r.via === "range" ? dim(" (range)") : ""}  ${dim("| " + first + tail)}` };
}

/** The lens rules from the skill that a machine can check. Warnings, not errors. */
function style(t: Tile): string[] {
  const out: string[] = [];
  const words = t.summary.trim().split(/\s+/).filter(Boolean).length;
  if (words > 35) out.push(`${t.title}: caption is ${words} words (aim ≤ 35)`);
  if (!t.summary.trim()) out.push(`${t.title}: empty caption`);
  if (t.status === "proposed" && t.change && !t.change.why) out.push(`${t.title}: proposed change without 'why'`);
  return out;
}

// ─────────────────────────────── commits ───────────────────────────────

/** The repository the shell is in: its top folder, or undefined. */
async function repoHere(): Promise<string | undefined> {
  try {
    const { stdout } = await promisify(execFile)("git", ["-C", logicalCwd(), "rev-parse", "--show-toplevel"]);
    return stdout.trim() || undefined;
  } catch { return undefined; }
}

/**
 * The lens folder (…/<TASK>-<slug>/lens) this command is about: --lens, or the
 * task in the current branch's name looked up in the nearest .analysis.
 */
async function lensDirFor(args: Args): Promise<string | undefined> {
  if (typeof args.lens === "string") {
    const d = path.resolve(logicalCwd(), args.lens);
    return existsSync(path.join(d, "lens")) ? path.join(d, "lens") : d;
  }
  const repo = await repoHere();
  // The branch name first, as the skill says: a config left from earlier work
  // on the default branch must not hand a new task branch someone else's lens.
  const branch = repo ? await currentBranch(repo) : undefined;
  const task = branch ? taskOfBranch(branch) : undefined;
  const root = analysisRoot(args);
  if (task && root) {
    const folder = await taskFolder(root, task);
    if (folder) return path.join(folder, "lens");
  }
  // Then a repository's own choice, for work on the default branch:
  // git config patchlens.lens <task folder>.
  if (repo) {
    const set = (await promisify(execFile)("git", ["-C", repo, "config", "--get", "patchlens.lens"]).catch(() => ({ stdout: "" }))).stdout.trim();
    if (set) {
      const d = path.resolve(repo, set);
      return existsSync(path.join(d, "lens")) ? path.join(d, "lens") : d;
    }
  }
  return undefined;
}

async function loadLensIn(dir: string): Promise<{ lens: Lens; base: string } | undefined> {
  // In a stable order, analysis.* first: readdir's order is the disk's.
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter(isLensFile)
    .sort((a, b) => Number(!/^analysis\./.test(a)) - Number(!/^analysis\./.test(b)) || a.localeCompare(b));
  const file = names.map((f) => path.join(dir, f))[0];
  if (!file) return undefined;
  return { lens: parseLens(await fs.readFile(file, "utf8"), file), base: baseOfLens(file) };
}

const NO_LENS = "no lens for this: pass --lens <task folder>, work on a branch named after the task (SHOP-1234-…) with its folder in .analysis, or set git config patchlens.lens <task folder>";

async function commits(args: Args): Promise<number> {
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  const notes = await readNotes(dir);
  const bySha = (sha: string) => notes.find((n) => n.note && (sha.startsWith(n.note.commit) || n.note.commit.startsWith(sha)));
  let missing = 0;
  for (const r of await reposOf(loaded.base, loaded.lens.repos)) {
    const list = await lensCommits(r.dir, loaded.lens.task, loaded.lens.since.get(r.name), loaded.lens.until.get(r.name));
    console.log(dim(`${r.name || path.basename(r.dir)} · ${list.length} commit${list.length === 1 ? "" : "s"}`));
    if (!list.length) {
      const branch = await currentBranch(r.dir);
      const named = !!branch && taskOfBranch(branch) === loaded.lens.task;
      const noBase = named && !loaded.lens.since.get(r.name) && !(await defaultBase(r.dir));
      console.log(dim(noBase
        ? `  (no default branch found — none of ${DEFAULT_BRANCHES.join(", ")} — so nothing says where the task starts; add git: [{ since: <sha> }] to the lens)`
        : named || loaded.lens.since.get(r.name)
        ? "  (no commits on the task yet)"
        : `  (this branch is not named after ${loaded.lens.task ?? "the task"} and the lens has no git: [{since}] — so no commits are the task's)`));
    }
    for (const c of list) {
      const n = bySha(c.sha);
      const gaps = n?.note ? missingWhys(n.note).length : 0;
      if (!n || gaps) missing++;
      const mark = !n ? red("✗ no note") : gaps ? yellow(`⚠ ${gaps} why missing`) : green("✓");
      console.log(`  ${c.short}  ${c.date}  ${mark.padEnd(tty ? 24 : 15)} ${c.subject}${c.pushed ? dim("  (pushed)") : ""}`);
    }
  }
  return missing ? 1 : 0;
}

async function noteCommit(args: Args): Promise<number> {
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  const top = (await repoHere()) ?? loaded.base;
  const repoName = path.relative(loaded.base, top);
  if (repoName.startsWith("..")) { console.error(`this repository (${top}) is not under the lens base ${loaded.base}`); return 2; }
  const rev = args._[1] ?? "HEAD";
  const { stdout } = await promisify(execFile)("git", ["-C", top, "log", "-1", "--format=%H%x09%h%x09%s", rev]).catch(() => ({ stdout: "" }));
  if (!stdout.trim()) { console.error(`no commit '${rev}' in ${top}`); return 2; }
  const [sha, short, subject] = stdout.trim().split("\t");
  const file = path.join(dir, "commits", `${short}.yaml`);
  // A new note starts from the whys written at pre-commit — the commit's and
  // each change's (same path + symbol): he may already have read them there.
  // An existing note keeps its own.
  // Only into the commit just made, in the repository they were written for:
  // given an older rev, or another repository, the whys stay where they are.
  const head = (await promisify(execFile)("git", ["-C", top, "rev-parse", "HEAD"]).catch(() => ({ stdout: "" }))).stdout.trim();
  const read = await readPrecommit(dir);
  if (read.broken) { console.error(brokenPrecommit(path.join(dir, "precommit.yaml"), read.broken)); return 1; }
  const written = read.note;
  const pre = written && sha === head && (written.repo ?? "") === repoName ? written : undefined;
  if (written && !pre) console.log(yellow(`  the pre-commit whys are for the next commit in ${written.repo || "this repository"} — not carried into ${short}; precommit.yaml stays`));
  const existing = existsSync(file) ? parseNote(await fs.readFile(file, "utf8")) : undefined;
  if (existing && (!existing.note || existing.problems.length)) { console.error(`${file} does not read cleanly, so it was left as it is — ${existing.problems.join("; ")}\n  fix it and rerun note-commit`); return 1; }
  const old = existing ? existing.note : pre;
  const note = buildNote(sha, repoName, subject, await commitChanges(top, sha), old);
  // The commit's own why starts from what its author told git: the first
  // paragraph of the message (or the subject). The changes' whys stay the
  // agent's — git cannot split a message per function.
  if (!note.why.trim()) note.why = (await commitMessage(top, sha)).body[0] ?? subject;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, noteText(note), "utf8");
  // The staged set is committed now: the pre-commit file has done its job.
  if (pre) await fs.rm(path.join(dir, "precommit.yaml"));
  console.log(file);
  const gaps = missingWhys(note);
  for (const c of note.changes) console.log(`  ${c.kind.padEnd(8)} ${c.path}${c.symbol ? " › " + c.symbol : ""}  +${c.added} -${c.removed}${c.why ? "" : dim("  ← why?")}`);
  unmatchedReport(note);
  usesReport(note);
  if (gaps.length) console.log(yellow(`  write ${gaps.length} why${gaps.length === 1 ? "" : "s"} in the file${old ? "" : ""}; 'tile' links a change to its analysis tile`));
  return 0;
}

/** Problems in the commit notes beside a lens: unknown tiles, missing whys (warnings). */
async function checkNotes(dir: string, lens: Lens): Promise<{ problems: string[]; warnings: string[]; count: number }> {
  const problems: string[] = [], warnings: string[] = [];
  const notes = await readNotes(dir);
  const pre = path.join(dir, "precommit.yaml");
  if (existsSync(pre)) {
    const r = parseNote(await fs.readFile(pre, "utf8"), { commit: STAGED });
    problems.push(...r.problems.map((p) => `precommit.yaml: ${p}${r.note ? "" : " — the tab shows no Pre-commit and a rerun refuses to overwrite it"}`));
  }
  for (const n of notes) {
    const name = path.basename(n.file);
    problems.push(...n.problems.map((p) => `${name}: ${p}`));
    if (!n.note) continue;
    for (const c of n.note.changes) if (c.tile && !lens.byId.has(c.tile)) problems.push(`${name}: ${c.path}${c.symbol ? " › " + c.symbol : ""} — tile '${c.tile}' is not in the lens`);
    const gaps = missingWhys(n.note);
    if (gaps.length) warnings.push(`${name}: ${gaps.length} why${gaps.length === 1 ? "" : "s"} missing (${gaps.slice(0, 3).join("; ")}${gaps.length > 3 ? "; …" : ""})`);
  }
  return { problems, warnings, count: notes.length };
}

/**
 * The pre-commit view's data: what is staged, per symbol, with the whys the
 * agent writes *before* committing — the moment he can still review and
 * comment. On the next note-commit those whys move into the commit's note, so
 * the reasons are written once. lens/precommit.yaml; a rerun keeps the whys.
 */
async function precommit(args: Args): Promise<number> {
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  const top = (await repoHere()) ?? loaded.base;
  const repoName = path.relative(loaded.base, top);
  if (repoName.startsWith("..")) { console.error(`this repository (${top}) is not under the lens base ${loaded.base}`); return 2; }
  const staged = await stagedChanges(top);
  const file = path.join(dir, "precommit.yaml");
  if (!staged.length) {
    if (existsSync(file)) await fs.rm(file);
    console.log("nothing staged");
    return 0;
  }
  const read = await readPrecommit(dir);
  if (read.broken) { console.error(brokenPrecommit(file, read.broken)); return 1; }
  const old = read.note;
  const note = buildNote(STAGED, repoName, "(staged, not committed yet)", staged, old);
  await fs.writeFile(file, noteText(note), "utf8");
  console.log(file);
  for (const c of note.changes) console.log(`  ${c.kind.padEnd(8)} ${c.path}${c.symbol ? " › " + c.symbol : ""}  +${c.added} -${c.removed}${c.why ? "" : dim("  ← why?")}`);
  const gaps = missingWhys(note);
  if (gaps.length) console.log(yellow(`  write ${gaps.length} why${gaps.length === 1 ? "" : "s"} — he reviews them in the Pre-commit view before you commit`));
  unmatchedReport(note);
  usesReport(note);
  return 0;
}

/** Whys that fit no change are kept in the file, not dropped — say so loudly. */
function unmatchedReport(note: CommitNote): void {
  for (const c of note.unmatched ?? []) console.log(yellow(`  unmatched why (no such change, kept under 'unmatched'): ${c.path}${c.symbol ? " › " + c.symbol : ""} — ${c.why || "(tile " + c.tile + ")"}`));
}

/** The logical layout draws `uses`: say which name no change here, and
 *  suggest it when several changes are drawn with no relation at all. */
function usesReport(note: CommitNote): void {
  const flow = flowLayout(note.changes.map((c, i) => ({ id: String(i), sha: note.commit, path: c.path, symbol: c.symbol, uses: c.uses, tile: c.tile })));
  for (const u of flow.unresolved) console.log(yellow(`  uses: no change here is called that — ${u}`));
  const named = note.changes.filter((c) => c.symbol).length;
  if (named >= 3 && !note.changes.some((c) => c.uses?.length)) {
    console.log(dim("  'uses' on a change (a symbol it calls or reads) draws the arrows of the tab's logical layout"));
  }
}

const STAGED = "staged";

/**
 * Whys written at pre-commit, by path + symbol. `broken`: the file is there
 * but does not parse — then nothing may overwrite it: every why the agent
 * wrote is in it (a hand-written `why: a: b` is not valid YAML).
 */
async function readPrecommit(dir: string): Promise<{ note?: CommitNote; broken?: string }> {
  const file = path.join(dir, "precommit.yaml");
  if (!existsSync(file)) return {};
  const r = parseNote(await fs.readFile(file, "utf8"), { commit: STAGED });
  // Any problem — `changes` as a mapping, an entry with `file:` for `path:` —
  // means something he wrote would not be read back: refuse, as for a file
  // that does not parse (fourth audit, D1).
  if (!r.note || r.problems.length) return { broken: r.problems.join("; ") || "unreadable" };
  return { note: r.note };
}

function brokenPrecommit(file: string, why: string): string {
  return `${file} does not read cleanly, so it was left as it is — ${why}\n` +
    `  fix it and rerun: 'changes' is a list of {path, symbol, why}; a why with ': ' or '#' in it needs quotes: why: "…"`;
}


/** `patchlens pr-opened <url>`: the agent's record that the PR is open (idea 39). */
async function prOpened(args: Args): Promise<number> {
  const url = args._[1];
  if (!url || !/^https?:\/\//.test(url)) { console.error("usage: patchlens pr-opened <the PR's web address>"); return 2; }
  const dir = await lensDirFor(args);
  if (!dir) { console.error(NO_LENS); return 2; }
  const here = await repoHere();
  await recordPr(dir, url, here ? (await currentBranch(here)) ?? "" : "");
  console.log(`recorded: ${url} — the tab shows the PR as open`);
  return 0;
}

/**
 * `patchlens pr-draft`: lens/pr.md from what the lens already knows — the
 * task and title, the extract, the changes under the analysis tiles they
 * carry out with their whys, the commits. The agent edits it; he reads and
 * approves it in the tab; the agent then opens the PR as a draft with it.
 * An existing pr.md is not overwritten without --force.
 */
async function prDraft(args: Args): Promise<number> {
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  const file = path.join(dir, "pr.md");
  if (existsSync(file) && args.force !== "true") { console.log(`${file} (exists; --force to rebuild)`); return 0; }
  const { lens, base } = loaded;
  const notes = (await readNotes(dir)).map((n) => n.note).filter((n): n is CommitNote => !!n);
  const lines: string[] = [`# ${lens.task ? lens.task + ": " : ""}${lens.title}`, ""];
  if (lens.extract) lines.push(lens.extract.trim(), "");
  // The changes, under the analysis tiles they carry out; the rest by file.
  const byTile = new Map<string, string[]>();
  const commits: string[] = [];
  for (const r of await reposOf(base, lens.repos)) {
    for (const c of await lensCommits(r.dir, lens.task, lens.since.get(r.name), lens.until.get(r.name))) {
      if (c.pushed) continue;
      const n = notes.find((x) => c.sha.startsWith(x.commit) || x.commit.startsWith(c.sha));
      commits.push(`- \`${c.short}\` ${c.subject}${n?.why ? ` — ${n.why}` : ""}`);
      for (const ch of n?.changes ?? []) {
        if (!ch.why) continue;
        const k = ch.tile && lens.byId.get(ch.tile)?.title || "";
        if (!byTile.has(k)) byTile.set(k, []);
        byTile.get(k)!.push(`- \`${ch.path}${ch.symbol ? " › " + ch.symbol : ""}\` — ${ch.why}`);
      }
    }
  }
  if (byTile.size) {
    lines.push("## Changes", "");
    for (const [k, items] of [...byTile].sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1))) {
      lines.push(`### ${k || "Other changes"}`, "", ...[...new Set(items)], "");
    }
  }
  if (commits.length) lines.push("## Commits", "", ...commits, "");
  await fs.writeFile(file, lines.join("\n"), "utf8");
  console.log(file);
  if (lens.lang && !/^en\b/i.test(lens.lang)) console.log(`  the whys are in '${lens.lang}': write this PR text in English before asking for its approval`);
  console.log(dim("  edit it; he approves it in the lens (PR); then: gh pr create --draft --title <first line> --body-file <the rest>"));
  return 0;
}

/**
 * `patchlens inputs [--all]`: his comments in the lens — open ones by default.
 * `patchlens inputs seen|done <id> [--reply "…"]`: mark one, with an answer he
 * will read under his comment. Read them before each step on a task.
 */
async function inputsCmd(args: Args): Promise<number> {
  const dir = await lensDirFor(args);
  if (!dir) { console.error(NO_LENS); return 2; }
  const [, sub, id] = args._;
  if (sub === "reply") {
    // An answer that keeps the conversation going: seen, not done — it is
    // his turn now, or the agent's work. `done --reply` settles it.
    const text = args._.slice(3).join(" ") || (typeof args.reply === "string" ? args.reply : "");
    if (!id || !text.trim()) { console.error(`usage: patchlens inputs reply <id> "…"`); return 2; }
    const ok = await updateInput(dir, id, "seen", text.trim());
    if (!ok) { console.error(`no comment '${id}'`); return 1; }
    // Not "keep waiting" blindly: a no may stand, or the approval may have come (idea 40).
    console.log(`${id}: answered — he reads it under his comment. next: patchlens status (it names the wait, or the rework a rejection needs)`);
    return 0;
  }
  if (sub === "seen" || sub === "done") {
    if (!id) { console.error(`usage: patchlens inputs ${sub} <id> [--reply "…"]`); return 2; }
    const ok = await updateInput(dir, id, sub, typeof args.reply === "string" ? args.reply : undefined);
    if (!ok) { console.error(`no comment '${id}'`); return 1; }
    console.log(`${id}: ${sub}`);
    return 0;
  }
  const all = await readInputs(dir);
  const shown = args.all === "true" ? all : all.filter((x) => x.status === "open");
  if (args.json === "true") { console.log(JSON.stringify(shown)); return 0; }
  if (!shown.length) { console.log(args.all === "true" ? "no comments" : "no open comments"); return 0; }
  for (const x of shown) {
    console.log(`${x.status === "open" ? yellow("●") : dim("○")} ${x.id}  ${dim(x.phase + " · " + x.where)}`);
    if (x.quote) console.log(dim(`    on: "${x.quote.length > 200 ? x.quote.slice(0, 200) + "…" : x.quote}"`));
    console.log(`    ${x.text}`);
    for (const m of x.thread) console.log(m.by === "agent" ? dim(`    ↳ you (agent): ${m.text}`) : `    ↪ he: ${m.text}`);
  }
  return 0;
}

type Stage = "commit" | "push" | "pr";
const isStage = (s: unknown): s is Stage => s === "commit" || s === "push" || s === "pr";

/** Whether his latest approval of a stage holds for exactly what is there now —
 *  the one check `approved` and `wait` share. */
async function stageVerdict(dir: string, base: string, repos: string[], kind: Stage): Promise<Verdict> {
  // The repository the agent stands in must be one the approval judges: a
  // linked worktree or a nested repository would otherwise stay ✓ for anything
  // committed there (third audit, G1).
  const here = await repoHere();
  if (here) {
    const real = (p: string) => fs.realpath(p).catch(() => path.resolve(p));
    const top = async (d: string) => real((await promisify(execFile)("git", ["-C", d, "rev-parse", "--show-toplevel"]).catch(() => ({ stdout: d }))).stdout.trim());
    const judged = await Promise.all((await reposOf(base, repos)).map((r) => top(r.dir)));
    const h = await real(here);
    if (judged.length && !judged.includes(h)) {
      return { ok: false, why: `you are in ${here}, which this lens does not judge (it judges ${judged.join(", ")}) — work in the task's repository, or list this one in repos:` };
    }
  }
  const now = {
    index: kind === "commit" ? await indexOf(base, repos) : undefined,
    text: kind === "pr" ? await fs.readFile(path.join(dir, "pr.md"), "utf8").catch(() => undefined) : undefined,
    pre: kind === "commit" ? textHash(await fs.readFile(path.join(dir, "precommit.yaml"), "utf8").catch(() => undefined)) : undefined,
  };
  return judge(await readApprovals(dir), kind, await headsOf(base, repos), now);
}

/**
 * `patchlens approved commit|push|pr`: whether he approved, in the lens,
 * exactly what is there now. Exit 0 approved, 1 not yet, 5 local only, 6 rejected, 7 stale. There is no
 * `approve` command on purpose: only he approves, in the tab.
 */
async function approved(args: Args): Promise<number> {
  const kind = args._[1];
  if (!isStage(kind)) { console.error("usage: patchlens approved commit | push | pr [--json]"); return 2; }
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  // --json: the same answer as data, no colours or marks to parse (idea 40).
  const json = args.json === "true";
  const answer = (code: number, o: Record<string, unknown>, text: () => void): number => {
    if (json) console.log(JSON.stringify({ stage: kind, code, ok: code === 0, ...o }));
    else text();
    return code;
  };
  if (kind === "push" && await localOnly(await reposOf(loaded.base, loaded.lens.repos))) {
    return answer(5, { why: LOCAL_ONLY, next: "tell him the commits stay local" }, () => console.log(`${red("✗")} push: ${LOCAL_ONLY}`));
  }
  // An open PR is past its approval: nothing to open, one message (idea 39).
  if (kind === "pr") {
    const repos = await reposOf(loaded.base, loaded.lens.repos);
    const b = repos.length ? (await pushTarget(repos[0].dir)).branch : "";
    // Only the task's own branch: another task's branch checked out in the
    // same repository has another task's PR.
    const o = await openPr(dir, repos[0]?.dir ?? "", branchOfTask(b, loaded.lens.task) ? b : "");
    // Only an open one blocks: after a merged or closed PR a new one may be
    // approved and opened (fifth audit, F4).
    if (o?.state === "open") {
      return answer(1, { why: `already ${o.state}`, url: o.url, next: "nothing to open — never open a second PR" }, () => {
        console.log(`${red("✗")} pr: already ${o.state === "open" ? "open" : o.state} — ${o.url}`);
        console.log(dim("  nothing to open: commits pushed to its branch go into it; never open a second one"));
      });
    }
  }
  const v = await stageVerdict(dir, loaded.base, loaded.lens.repos, kind);
  const stage = { commit: ["Pre-commit", "commit"], push: ["Before push", "push"], pr: ["PR", "open the PR"] }[kind];
  const hint = v.rejected !== undefined && !v.reworked ? `he rejected it: rework, then ask him to look at "${stage[0]}" again — do not ${stage[1]} before a new approval`
    : v.reworked ? `reworked since his no: ask him to look at "${stage[0]}" again and wait — do not ${stage[1]} before a new approval`
    : !v.ok ? `ask him to look at "${stage[0]}" in the lens and approve — do not ${stage[1]} before` : "";
  const skew = v.approval?.build && v.approval.build !== BUILD && BUILD !== "dev" ? v.approval.build : undefined;
  // One table with wait's (idea 40): 0 approved, 6 his no stands, 7 stale —
  // he approved and something changed — 1 not approved yet (not asked, used
  // up by a commit, reworked since his no), 5 local only.
  return answer(verdictCode(v), {
    why: v.why, ...(v.rejected !== undefined ? { reason: v.rejected, reworked: !!v.reworked } : {}),
    he_saw: v.approval?.commits ?? [], ...(skew ? { approved_in_build: skew, cli_build: BUILD } : {}),
    next: v.ok ? { commit: "git commit, then patchlens note-commit", push: "git push", pr: "open the draft PR, then patchlens pr-opened <url>" }[kind] : hint,
  }, () => {
    console.log(`${v.ok ? green("✓") : red("✗")} ${kind}: ${v.why}`);
    if (v.approval?.commits.length) console.log(dim(`  he saw: ${v.approval.commits.join(", ")}`));
    // Version skew: the tab that approved ran another build than this CLI.
    if (skew) console.log(dim(`  note: approved in a tab running PatchLens ${skew}; this CLI is ${BUILD}. If the check and the tab disagree, he reloads the window and approves again.`));
    if (hint) console.log(dim(`  ${hint}`));
  });
}

/**
 * `patchlens why` / `patchlens uses` (idea 40): write into precommit.yaml
 * through the CLI, so the YAML is always quoted right — hand editing was the
 * main way whys got lost (an agent's unquoted ": " emptied a whole file). The change is named as
 * `path#symbol` (or path alone), from the repository or the lens base.
 */
async function editPrecommit(args: Args, edit: (note: CommitNote, find: (ref: string) => CommitNote["changes"][number] | undefined) => string | undefined): Promise<number> {
  const dir = await lensDirFor(args);
  if (!dir) { console.error(NO_LENS); return 2; }
  const file = path.join(dir, "precommit.yaml");
  const read = await readPrecommit(dir);
  if (read.broken) { console.error(brokenPrecommit(file, read.broken)); return 1; }
  if (!read.note) { console.error("no precommit.yaml: stage, then patchlens precommit"); return 1; }
  const note = read.note;
  const find = (ref: string) => {
    const want = changeKey({ path: ref }, note.repo);
    return note.changes.find((c) => changeKey(c, note.repo) === want || (!ref.includes("#") && c.path === ref && !c.symbol));
  };
  const problem = edit(note, find);
  if (problem) {
    console.error(problem);
    console.error(dim(`  the changes: ${note.changes.map((c) => `${c.path}${c.symbol ? "#" + c.symbol : ""}`).join(", ")}`));
    return 1;
  }
  await fs.writeFile(file, noteText(note), "utf8");
  const gaps = missingWhys(note);
  console.log(gaps.length ? `written; ${gaps.length} why${gaps.length === 1 ? "" : "s"} still missing: ${gaps.join("; ")}` : "written; every why is there — ask him to look at Pre-commit");
  return 0;
}

async function whyCmd(args: Args): Promise<number> {
  if (typeof args.commit === "string") {
    const text = args.commit.trim();
    if (!text) { console.error(`usage: patchlens why --commit "…"`); return 2; }
    return editPrecommit(args, (note) => { note.why = text; return undefined; });
  }
  const ref = args._[1];
  const text = args._.slice(2).join(" ").trim();
  if (!ref || !text) { console.error(`usage: patchlens why <path[#symbol]> "…" [--tile <id>]   or   patchlens why --commit "…"`); return 2; }
  return editPrecommit(args, (_note, find) => {
    const c = find(ref);
    if (!c) return `no staged change '${ref}' in precommit.yaml`;
    c.why = text;
    if (typeof args.tile === "string") c.tile = args.tile || undefined;
    return undefined;
  });
}

async function usesCmd(args: Args): Promise<number> {
  const [, ref, to] = args._;
  if (!ref || !to) { console.error(`usage: patchlens uses <path[#symbol]> <what it uses> [--label reads]`); return 2; }
  return editPrecommit(args, (_note, find) => {
    const c = find(ref);
    if (!c) return `no staged change '${ref}' in precommit.yaml`;
    const label = typeof args.label === "string" && args.label.trim() ? args.label.trim() : undefined;
    const uses = (c.uses ?? []).filter((u) => u.to !== to);
    c.uses = [...uses, { to, ...(label ? { label } : {}) }];
    return undefined;
  });
}

/** A verdict as `approved`'s exit code: one table with `wait`'s (idea 40). */
function verdictCode(v: Verdict): number {
  return v.ok ? 0 : v.rejected !== undefined && !v.reworked ? 6 : v.stale ? 7 : 1;
}

/**
 * `patchlens status [--json]`: where the task stands, in one call, and the one
 * command to run next (idea 40) — instead of inputs + approved + commits run
 * by hand, often incompletely. Reads only; never acts.
 */
async function status(args: Args): Promise<number> {
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  const { base, lens } = loaded;
  const repos = await reposOf(base, lens.repos);
  const notes = await readNotes(dir);
  const noted = (sha: string) => notes.find((n) => n.note && (sha.startsWith(n.note.commit) || n.note.commit.startsWith(sha)));
  const repoRows = await Promise.all(repos.map(async (r) => {
    const list = await lensCommits(r.dir, lens.task, lens.since.get(r.name), lens.until.get(r.name));
    const stagedNow = await stagedChanges(r.dir);
    return {
      name: r.name, branch: (await currentBranch(r.dir)) ?? "HEAD",
      staged: stagedNow.length,
      unpushed: list.filter((c) => !c.pushed).map((c) => c.short),
      unnoted: list.filter((c) => { const n = noted(c.sha); return !n?.note || missingWhys(n.note).length > 0; }).map((c) => c.short),
      staged_changes: stagedNow,
    };
  }));
  // The pre-commit: is there one, does it read, does it match what is staged, are the whys written.
  const read = await readPrecommit(dir);
  const pre = read.broken ? { state: "broken" as const, problem: read.broken }
    : read.note ? {
      state: "ok" as const, repo: read.note.repo, changes: read.note.changes.length, missing: missingWhys(read.note).length,
      drift: driftAcross(repoRows.map((r) => ({ name: r.name, staged: r.staged_changes })), read.note) || undefined,
    }
    : { state: "none" as const };
  const local = await localOnly(repos);
  const verdict = async (k: Stage) => { const v = await stageVerdict(dir, base, lens.repos, k); return { code: verdictCode(v), why: v.why }; };
  const commit = await verdict("commit");
  const push = local ? { code: 5, why: LOCAL_ONLY } : await verdict("push");
  const seenPr = await openPr(dir, repos[0]?.dir ?? "", branchOfTask(repoRows[0]?.branch, lens.task) ? repoRows[0].branch : "");
  const opened = seenPr?.state === "open" ? seenPr : undefined;
  const prText = existsSync(path.join(dir, "pr.md"));
  const pr = opened ? { code: 1, why: `already ${opened.state}: ${opened.url}`, opened }
    : seenPr ? { code: 1, why: `${seenPr.state}: ${seenPr.url} — a new PR only if the task goes on`, opened: seenPr }
    : !prText ? { code: 1, why: "no PR text yet (patchlens pr-draft writes lens/pr.md)" }
    : await verdict("pr");
  const owed = (await readInputs(dir)).filter((x) => x.status === "open")
    .map((x) => ({ id: x.id, where: x.where, last: [...x.thread].reverse().find((m) => m.by === "you")?.text ?? x.text }));
  const staged = repoRows.reduce((n, r) => n + r.staged, 0);
  // No upstream yet: a plain `git push` fails; set it while pushing (fifth audit, F2).
  const target = repos[0] ? await pushTarget(repos[0].dir) : undefined;
  const pushCmd = target && /\((new branch there|no upstream set)\)$/.test(target.upstream)
    ? `git push -u ${target.upstream.split("/")[0]} ${target.branch}` : "git push";
  const unpushed = repoRows.flatMap((r) => r.unpushed);
  const unnoted = repoRows.flatMap((r) => r.unnoted);

  // The next step — the first that applies, in the order the skill works.
  const next = ((): { run: string; why: string } => {
    if (owed.length) return { run: "patchlens inputs", why: `${owed.length} comment${owed.length === 1 ? "" : "s"} from him owed an answer — read, act or answer (inputs reply <id> "…"), before anything else` };
    if (pre.state === "broken") return { run: `edit ${path.join(dir, "precommit.yaml")}`, why: `precommit.yaml does not read cleanly (${pre.problem}) — fix it, then patchlens precommit` };
    if (commit.code === 6) return { run: REWORK.commit, why: `he rejected the commit: ${commit.why.replace(/^rejected: /, "")}` };
    if (push.code === 6) return { run: REWORK.push, why: `he rejected the push: ${push.why.replace(/^rejected: /, "")}` };
    if (pr.code === 6) return { run: REWORK.pr, why: `he rejected the PR text: ${pr.why.replace(/^rejected: /, "")}` };
    if (staged && (pre.state === "none" || (pre.state === "ok" && pre.drift))) return { run: "patchlens precommit", why: pre.state === "none" ? "changes are staged and not described" : `what is staged is not what precommit.yaml describes (${pre.state === "ok" ? pre.drift : ""})` };
    if (pre.state === "ok" && staged && pre.missing) return { run: `write the whys in ${path.join(dir, "precommit.yaml")}`, why: `${pre.missing} why${pre.missing === 1 ? "" : "s"} missing` };
    if (pre.state === "ok" && staged) return commit.code === 0
      ? { run: "git commit -m \"…\"   then patchlens note-commit", why: "he approved exactly what is staged" }
      : { run: "patchlens wait --for commit   (in the background)", why: `ask him to look at Pre-commit — ${commit.why}` };
    if (unnoted.length) return { run: `patchlens note-commit ${unnoted[unnoted.length - 1]}`, why: `${unnoted.length} commit${unnoted.length === 1 ? "" : "s"} without a note or with whys missing: ${unnoted.join(", ")}` };
    // The PR text comes before the push: he approves both (skill, step 5) —
    // from a task branch; work pushed straight to a default branch has no PR
    // (fifth audit, F3).
    const onTask = repoRows[0] && !DEFAULT_BRANCHES.includes(repoRows[0].branch);
    if (onTask && unpushed.length && !opened && !prText) return { run: "patchlens pr-draft", why: "no PR text yet — write it before asking for the push; he approves both" };
    if (unpushed.length && push.code !== 5) return push.code === 0
      ? { run: pushCmd, why: "he approved the push of exactly these commits" }
      : { run: "patchlens wait --for push   (in the background)", why: `ask him to look at Before push — ${push.why}` };
    if (!opened && unpushed.length === 0 && repos.length && prText) return pr.code === 0
      ? { run: "open the draft PR (references/timeline.md), then patchlens pr-opened <url>", why: "he approved the PR text" }
      : { run: "patchlens wait --for pr   (in the background)", why: `ask him to look at the PR — ${pr.why}` };
    return { run: "", why: "nothing waits — the next step is the task's own work" };
  })();

  const out = {
    lens: dir, task: lens.task ?? "", lang: lens.lang ?? "en",
    repos: repoRows.map(({ staged_changes: _s, ...r }) => r),
    precommit: pre, commit, push, pr: { ...pr, text: prText },
    comments_owed: owed, next,
  };
  if (args.json === "true") { console.log(JSON.stringify(out, null, 2)); return 0; }
  console.log(`${lens.task ?? path.basename(path.dirname(dir))} · ${dir}`);
  for (const r of out.repos) console.log(dim(`  ${r.name || "(base)"} · ${r.branch} · ${r.staged} staged · ${r.unpushed.length} not pushed${r.unnoted.length ? ` · ${r.unnoted.length} without whys` : ""}`));
  const mark = (c: number) => (c === 0 ? green("✓") : c === 6 ? red("✗") : c === 7 ? yellow("↻") : dim("·"));
  console.log(`  pre-commit: ${pre.state === "none" ? "none" : pre.state === "broken" ? red("broken — " + pre.problem) : `${pre.changes} changes, ${pre.missing} why${pre.missing === 1 ? "" : "s"} missing${pre.drift ? yellow(" · drift: " + pre.drift) : ""}`}`);
  console.log(`  ${mark(commit.code)} commit (${commit.code}): ${commit.why}`);
  console.log(`  ${mark(push.code)} push (${push.code}): ${push.why}`);
  console.log(`  ${mark(pr.code)} pr (${pr.code}): ${pr.why}`);
  if (owed.length) for (const x of owed) console.log(yellow(`  ● ${x.id} (${x.where}): ${x.last}`));
  console.log(`next: ${next.run || "—"}${next.why ? dim("   # " + next.why) : ""}`);
  return 0;
}

/** Comments he left since the wait began. */
/** New comments, and comments he replied to again, since `turns` was taken. */
async function newComments(dir: string, turns: Map<string, number>): Promise<Input[]> {
  const all = await readInputs(dir);
  const now = hisTurns(all);
  return all.filter((x) => x.status === "open" && (now.get(x.id) ?? 0) > (turns.get(x.id) ?? 0));
}

/**
 * `patchlens wait --for commit|push|pr [--timeout 30m]`: block until he acts in
 * the lens — the approval of that stage, or a new comment — and say which.
 * Already approved: returns at once. Checks once a second inside this process,
 * so an agent running it in the background spends nothing while he thinks.
 * Waking up is not an approval: the agent still runs `patchlens approved`.
 * Exit 0 approved, 4 a new comment or his reply (read it: patchlens inputs),
 * 6 rejected (his reason is printed), 3 timed out, 5 `--for push` where no
 * repository has a remote (nothing to wait for).
 */
async function waitCmd(args: Args): Promise<number> {
  const kind = args.for;
  if (!isStage(kind)) { console.error("usage: patchlens wait --for commit | push | pr [--timeout 30m] [--json]"); return 2; }
  const dir = await lensDirFor(args);
  const loaded = dir && await loadLensIn(dir);
  if (!dir || !loaded) { console.error(NO_LENS); return 2; }
  waitJson = args.json === "true";
  // Nothing to wait for: no approval of a push can come where there is no remote.
  if (kind === "push" && await localOnly(await reposOf(loaded.base, loaded.lens.repos))) {
    return woke(5, { event: "local_only", stage: kind, why: LOCAL_ONLY, next: "tell him the commits stay local; do not wait for a push" },
      [`LOCAL ONLY — ${LOCAL_ONLY}. The task's commits stay local; tell him, and do not wait for a push.`]);
  }
  // A pre-commit he cannot see can never be approved: say so, do not wait on it (idea 40).
  if (kind === "commit") {
    const read = await readPrecommit(dir);
    if (read.broken) { console.error(brokenPrecommit(path.join(dir, "precommit.yaml"), read.broken)); return 2; }
  }
  const deadline = Date.now() + parseDuration(typeof args.timeout === "string" ? args.timeout : "30m");
  // A comment already waiting for the agent's answer wakes at once: it was
  // there before this wait, so "new since the wait began" would never see it
  // (fourth audit, G3). Answer it, then wait again.
  const owed = (await readInputs(dir)).filter((x) => x.status === "open");
  if (owed.length) return wokeComment(owed);
  const seen = hisTurns(await readInputs(dir));
  // A no that still stands — nothing reworked since — wakes at once: he may
  // have commented and rejected in one go, and the agent woke on the comment
  // (fourth audit, G1). A reworked one waits for his next word.
  const ofKind = async () => (await readApprovals(dir)).filter((a) => a.kind === kind).length;
  const first = await stageVerdict(dir, loaded.base, loaded.lens.repos, kind);
  if (first.rejected !== undefined && !first.reworked) return wokeRejected(kind, first.rejected);
  // Only a new word on this stage counts — a push approval must not wake a
  // wait for the PR with an old no (G2).
  const before = await ofKind();
  for (;;) {
    // A comment first: he may have commented and approved in one go; the agent reads it before acting.
    const fresh = await newComments(dir, seen);
    if (fresh.length) return wokeComment(fresh);
    const v = await stageVerdict(dir, loaded.base, loaded.lens.repos, kind);
    if (v.ok) return wokeApproved(kind, (await readInputs(dir)).filter((x) => x.status === "open").length);
    if (v.rejected !== undefined && !v.reworked && (await ofKind()) > before) return wokeRejected(kind, v.rejected);
    if (Date.now() > deadline) return wokeTimeout(kind, args.timeout);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** --json on wait: one line of data instead of prose (idea 40). */
let waitJson = false;

/** What woke the wait, in words — with the exact next command last — or as data. */
function woke(code: number, data: Record<string, unknown> & { next: string }, lines: string[]): number {
  if (waitJson) console.log(JSON.stringify({ code, ...data }));
  else { for (const l of lines) console.log(l); console.log(`next: ${data.next}`); }
  return code;
}

function wokeApproved(kind: Stage, open = 0): number {
  const lines = [`APPROVED ${kind} — a wake-up, not a licence: now run \`patchlens approved ${kind}\` on its own and act only if it exits 0`];
  if (open) lines.push(`  but ${open} comment${open === 1 ? "" : "s"} from him still open: read them first (patchlens inputs) — act on them or answer before you ${kind === "pr" ? "open the PR" : kind}`);
  return woke(0, { event: "approved", stage: kind, open_comments: open, next: open ? "patchlens inputs" : `patchlens approved ${kind}` }, lines);
}

function wokeComment(fresh: Input[]): number {
  const lines = ["COMMENT — NOT AN APPROVAL. Do not commit, push or open a PR on this."];
  const items = fresh.map((x) => {
    const last = [...x.thread].reverse().find((m) => m.by === "you");
    lines.push(last ? `  ${x.id} (${x.where}) — he replied: ${last.text}` : `  ${x.id} (${x.where}): ${x.text}`);
    return { id: x.id, where: x.where, text: last?.text ?? x.text, reply: !!last };
  });
  lines.push("Read the conversation (patchlens inputs), answer it, then start wait again.");
  return woke(4, { event: "comment", comments: items, next: `patchlens inputs reply ${fresh[0].id} "…"   (or done ${fresh[0].id} --reply "…" when settled), then wait again` }, lines);
}

/** What reworking means per stage: a rejected push is fixed by a new commit
 *  (with its own pre-commit approval) — rewriting pr.md never changed it and
 *  every wait said "rejected" again (docs audit). */
const REWORK: Record<Stage, string> = {
  commit: "restage, or change the whys, and rerun patchlens precommit",
  push: "make the change as a new commit (it gets its own pre-commit approval), then ask for the push again",
  pr: "rewrite lens/pr.md",
};

function wokeRejected(kind: Stage, reason: string): number {
  const lines = [`REJECTED ${kind} — he said no: ${reason}`,
    `Do not ${kind === "pr" ? "open the PR" : kind}. Read his reason and his comments (patchlens inputs), rework, ` +
    REWORK[kind] + `, tell him what changed, and start wait again: only a new approval lifts it.`];
  return woke(6, { event: "rejected", stage: kind, reason, next: `${REWORK[kind]}, then wait again` }, lines);
}

const LOCAL_ONLY = "nothing to push — no repository of this lens has a remote";

function wokeTimeout(kind: Stage, timeout: unknown): number {
  const after = typeof timeout === "string" ? timeout : "30m";
  return woke(3, { event: "timeout", stage: kind, after, next: `tell him "${{ commit: "Pre-commit", push: "Before push", pr: "PR" }[kind]}" waits for him, and stop` },
    [`TIMEOUT — still no approval of "${kind}" after ${after}. Tell him which stage waits, and stop.`]);
}


/** "30m", "90s", "1h", or minutes as a bare number. */
function parseDuration(s: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h)?$/.exec(s.trim());
  if (!m) return 30 * 60_000;
  const n = Number(m[1]);
  return n * (m[2] === "s" ? 1000 : m[2] === "h" ? 3_600_000 : 60_000);
}

// ─────────────────────────────── hooks ───────────────────────────────
//
// Git hooks that remind and never block (decided with him, 2026-12-10): every
// script ends with `exit 0`, and is silent where there is no lens for the
// branch. Installed into the repository's hooks folder, never committed.

const HOOKS = ["pre-commit", "post-commit", "pre-push"] as const;
const MARK = "# patchlens: reminds, never blocks";

async function hooksDir(repo: string): Promise<string> {
  const { stdout } = await promisify(execFile)("git", ["-C", repo, "rev-parse", "--git-path", "hooks"]);
  return path.resolve(repo, stdout.trim());
}

async function hooksCmd(args: Args): Promise<number> {
  const sub = args._[1];
  const repo = await repoHere();
  if (!repo) { console.error("not in a git repository"); return 2; }
  const dir = await hooksDir(repo);
  if (sub === "install") {
    await fs.mkdir(dir, { recursive: true });
    for (const h of HOOKS) {
      const file = path.join(dir, h);
      const line = `command -v patchlens >/dev/null 2>&1 && patchlens hook ${h} "$@" || true`;
      if (existsSync(file) && !(await fs.readFile(file, "utf8")).includes(MARK)) {
        console.log(`${yellow("⚠")} ${h}: a hook is already there; not touched. To add PatchLens to it, append:\n    ${line}`);
        continue;
      }
      await fs.writeFile(file, `#!/bin/sh\n${MARK}\n${line}\nexit 0\n`, { mode: 0o755 });
      console.log(`${green("✓")} ${h}`);
    }
    return 0;
  }
  if (sub === "uninstall") {
    for (const h of HOOKS) {
      const file = path.join(dir, h);
      if (existsSync(file) && (await fs.readFile(file, "utf8")).includes(MARK)) { await fs.rm(file); console.log(`removed ${h}`); }
    }
    return 0;
  }
  console.error("usage: patchlens hooks install | uninstall");
  return 2;
}

/** What a hook says. Always exit 0: a reminder, never a gate. */
async function hook(args: Args): Promise<number> {
  try {
    const name = args._[1];
    const dir = await lensDirFor(args);
    const loaded = dir && await loadLensIn(dir);
    const repo = await repoHere();
    if (!dir || !loaded || !repo) return 0;   // no lens for this branch: nothing to say
    const say = (s: string) => console.error(`PatchLens · ${s}`);
    if (name === "pre-commit") {
      const staged = await stagedChanges(repo);
      if (!staged.length) return 0;
      const repoName = path.relative(loaded.base, repo);
      const full = (p: string) => (repoName ? `${repoName}/${p}` : p);
      const tiles = [...loaded.lens.byId.values()];
      // A dbt tile names its model, not its file: find the file, as the tab does.
      const fileOf = new Map<string, string | undefined>();
      for (const x of tiles) {
        if (x.path) fileOf.set(x.id, x.path);
        else if (x.dbt) { const abs = await dbtFile(loaded.base, x.dbt); fileOf.set(x.id, abs && path.relative(loaded.base, abs).split(path.sep).join("/")); }
      }
      const hit = new Set<string>(), outside: string[] = [];
      for (const c of staged) {
        const t = tiles.find((x) => fileOf.get(x.id) === full(c.path) && (!x.symbol || !c.symbol || x.symbol === c.symbol || c.symbol.endsWith("." + x.symbol)));
        if (t) hit.add(t.title); else outside.push(`${c.path}${c.symbol ? " › " + c.symbol : ""}`);
      }
      say(`staged ${staged.length} change${staged.length === 1 ? "" : "s"}${hit.size ? `; touches ${[...hit].join(", ")}` : ""}`);
      const open = (await readInputs(dir)).filter((x) => x.status === "open");
      if (open.length) say(`${open.length} comment${open.length === 1 ? "" : "s"} from him still open: patchlens inputs`);
      if (outside.length) say(`not in the lens: ${outside.slice(0, 5).join("; ")}${outside.length > 5 ? "; …" : ""}`);
      const v = await stageVerdict(dir, loaded.base, loaded.lens.repos, "commit");
      say(v.ok ? "commit approved in the lens" : `commit NOT approved in the lens — ${v.why}. An agent commits only after \`patchlens approved commit\` exits 0`);
    } else if (name === "post-commit") {
      const short = (await promisify(execFile)("git", ["-C", repo, "rev-parse", "--short", "HEAD"])).stdout.trim();
      if (!existsSync(path.join(dir, "commits", `${short}.yaml`))) {
        say(existsSync(path.join(dir, "precommit.yaml"))
          ? `${short}: the pre-commit whys are waiting — patchlens note-commit carries them into its note`
          : `${short} has no note yet: patchlens note-commit`);
      }
    } else if (name === "pre-push") {
      const notes = await readNotes(dir);
      const owed: string[] = [];
      for (const r of await reposOf(loaded.base, loaded.lens.repos)) {
        for (const c of await lensCommits(r.dir, loaded.lens.task, loaded.lens.since.get(r.name), loaded.lens.until.get(r.name))) {
          if (c.pushed) continue;
          const n = notes.find((x) => x.note && (c.sha.startsWith(x.note.commit) || x.note.commit.startsWith(c.sha)))?.note;
          if (!n) owed.push(`${c.short} (no note)`);
          else if (missingWhys(n).length) owed.push(`${c.short} (${missingWhys(n).length} whys)`);
        }
      }
      say(owed.length ? `whys owed before this push: ${owed.join(", ")} — the lens shows it under 'Before push'` : "every commit has its why");
      const v = judge(await readApprovals(dir), "push", await headsOf(loaded.base, loaded.lens.repos));
      say(v.ok ? `push approved in the lens (${v.why})` : `push not approved in the lens — ${v.why}`);
    }
  } catch { /* a reminder must never break git */ }
  return 0;
}

// ─────────────────────────────── where / init ───────────────────────────────

/** The nearest `.analysis` folder up from `from`, or --root. */
function analysisRoot(args: Args, from = "."): string | undefined {
  if (typeof args.root === "string") {
    const r = path.resolve(args.root);
    return path.basename(r) === ".analysis" ? r : path.join(r, ".analysis");
  }
  for (let dir = path.resolve(logicalCwd(), from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".analysis"))) return path.join(dir, ".analysis");
    if (path.dirname(dir) === dir) return undefined;
  }
}

async function taskFolder(root: string, task: string): Promise<string | undefined> {
  const names = await fs.readdir(root).catch(() => [] as string[]);
  // Keys in any case: a branch `name/shop-12/x` gives SHOP-12, a folder may be `shop-12-x`.
  const t = task.toLowerCase();
  const hit = names.find((n) => (n.toLowerCase() === t || n.toLowerCase().startsWith(t + "-")) && isDirSync(path.join(root, n)));
  return hit ? path.join(root, hit) : undefined;
}

/** Where a new .analysis would go, from his choice; a problem when there is none. */
async function plannedRoot(): Promise<{ root: string; exclude?: string } | { problem: string }> {
  const place = await readPlace();
  if (!place) {
    return { problem: `no .analysis folder here or above. Pass --root, or choose once where lenses go: patchlens place repo (in each repository, hidden from git) | patchlens place beside (one folder above the repositories)` };
  }
  return placeFor(process.cwd(), place);
}

/** `patchlens place [repo|beside]`: show or set where a new .analysis goes. */
async function placeCmd(args: Args): Promise<number> {
  const want = args._[1];
  if (want === undefined) {
    const p = await readPlace();
    console.log(p ? `${p}  (${configFile()})` : `not chosen yet — patchlens place repo | beside  (${configFile()})`);
    return 0;
  }
  if (!PLACES.includes(want as Place)) { console.error("usage: patchlens place [repo | beside]"); return 2; }
  await writePlace(want as Place);
  console.log(`${want}: a new .analysis goes ${want === "repo" ? "into the repository, listed in .git/info/exclude" : "into the folder above the repository"}  (${configFile()})`);
  return 0;
}

async function where(args: Args): Promise<number> {
  const [, task, slug] = args._;
  if (!task) { console.error("usage: patchlens where <TASK-ID> [slug]"); return 2; }
  const found = analysisRoot(args);
  const planned = found ? undefined : await plannedRoot();
  if (!found && "problem" in planned!) { console.error(planned!.problem); return 2; }
  const root = found ?? (planned as { root: string }).root;
  const existing = found ? await taskFolder(root, task) : undefined;
  if (existing) { console.log(path.join(existing, "lens")); return 0; }
  if (!slug) { console.error(`no folder for ${task} in ${root} yet; give a slug to see where it would go`); return 1; }
  console.log(path.join(root, `${task}-${slug}`, "lens") + "  (new)");
  return 0;
}

async function init(args: Args): Promise<number> {
  const [, task, slug] = args._;
  if (!task || !slug) { console.error("usage: patchlens init <TASK-ID> <slug> [--title …] [--agent …] [--lang …]"); return 2; }
  let root = analysisRoot(args);
  if (!root) {
    // None yet: make it where he chose (patchlens place), never somewhere else.
    const planned = await plannedRoot();
    if ("problem" in planned) { console.error(planned.problem); return 2; }
    for (const d of await makeAnalysis(planned)) console.error(dim(d));
    root = planned.root;
  }
  const folder = (await taskFolder(root, task)) ?? path.join(root, `${task}-${slug}`);
  const file = path.join(folder, "lens", "analysis.yaml");
  if (existsSync(file)) { console.error(`already there: ${file}`); return 1; }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const schemaPath = path.resolve(__dirname, "..", "schema", "lens.schema.json");
  const title = typeof args.title === "string" ? args.title : slug.replace(/-/g, " ");
  const agent = typeof args.agent === "string" ? args.agent : "";
  // The prose language: asked for, else the user's standing choice in git config.
  const lang = (typeof args.lang === "string" ? args.lang
    : (await promisify(execFile)("git", ["config", "--get", "patchlens.lang"]).catch(() => undefined))?.stdout ?? "").trim();
  // `--lang ""` or `--lang en`: English, over any standing choice. Anything
  // else must be a language tag, not a typo written into the lens.
  if (lang && !validLang(lang)) { console.error(`--lang '${lang}' is not a language tag (uk, en, pt-BR …)`); return 2; }
  // .analysis above the repositories (his layout, or `place beside`): the base
  // is not a repository, so without repos: no approval could ever pass. The
  // repository we stand in is the first one.
  const repos: string[] = [];
  const base = path.dirname(root);
  if (!(await reposOf(base, [])).length) {
    const top = (await promisify(execFile)("git", ["rev-parse", "--show-toplevel"]).catch(() => undefined))?.stdout.trim();
    const real = async (p: string) => fs.realpath(p).catch(() => path.resolve(p));
    if (top && path.dirname(await real(top)) === await real(base)) repos.push(path.basename(top));
  }
  await fs.writeFile(file, skeleton(task, title, agent, schemaPath, repos, lang), "utf8");
  console.log(file);
  return 0;
}

function skeleton(task: string, title: string, agent: string, schemaPath: string, repos: string[] = [], lang = ""): string {
  const today = new Date().toISOString().slice(0, 10);
  return `# yaml-language-server: $schema=${schemaPath}
# A lens: the map of the code this task touches. Grow it during discovery —
# a tile as soon as a piece of code turns out to matter — and run
# \`patchlens check\` until it is clean. Rewrite the extract last.
version: 1
task: ${task}
title: ${JSON.stringify(title)}
created: ${today}
${agent ? `agent: ${JSON.stringify(agent)}\n` : ""}${lang ? `lang: ${JSON.stringify(lang)}   # the prose; identifiers, code and terms stay English\n` : ""}${repos.length ? `repos: [${repos.join(", ")}]   # the task's repositories under this folder; add more as the task grows\n` : ""}extract: |
  **The task:** …
  **What was found:** …
  **The plan:** …
groups:
  - title: "1 · …"
    summary: …
    tiles: []
`;
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => { console.error(e instanceof Error ? e.stack : e); process.exitCode = 2; },
);

/** The dbt lineage as the tab will draw it, column by column. */
export function lineageReport(l: Lineage): string {
  const out = [dim(`  dbt lineage · ${l.nodes.length} models · ${l.edges.length} arrows (upstream first):`)];
  l.columns.forEach((col, i) => out.push(dim(`    ${i + 1}. ${col.join(", ")}`)));
  for (const e of l.edges) out.push(dim(`    ${e.from} → ${e.to}${e.via === "ref" ? "" : `  (${e.label}${e.via === "both" ? ", also ref" : ", link only"})`}`));
  if (l.loose.length) out.push(dim(`    not connected: ${l.loose.join(", ")}`));
  return out.join("\n");
}
