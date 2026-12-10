// patchlens — the command line for agents that write lenses.
//
//   patchlens check [lens]                 schema, every symbol, every link
//   patchlens where <TASK-ID> [slug]       where this task's lens lives
//   patchlens init  <TASK-ID> <slug> [--title …] [--agent …]
//
// The point of `check` is that an agent can verify its own lens without a
// human or a VS Code window: which lines each tile resolves to, by which
// means, and the closest names when a symbol is wrong. It uses the same
// resolver as the extension, so "check passed" means "the tab will find it" —
// except that a CLI has no language server, so it parses.
//
// Output is for an agent to read: problems first, one line per item, no colour
// unless the output is a terminal.

import { existsSync, statSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import Ajv from "ajv";
import schema from "../schema/lens.schema.json";
import { isLensFile, parseLens, readLensText, type Lens, type Tile } from "./lens";
import { dbtFile } from "./resolve/dbt";
import { baseOfLens, inside } from "./resolve/paths";
import { closest, findSymbol, langOf, outline, outlineNames, type Block } from "./resolve/symbols";

const tty = process.stdout.isTTY;
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint("31"), green = paint("32"), yellow = paint("33"), dim = paint("2");

const USAGE = `patchlens — write and check lenses (PatchLens for Agents)

  patchlens check [lens]                   check a lens file, or the lens/ folder it is in
                                           (default: lens/ in the current folder)
  patchlens where <TASK-ID> [slug]         print the task's lens folder (existing, or where a new one goes)
  patchlens init  <TASK-ID> <slug>         create <.analysis>/<TASK-ID>-<slug>/lens/analysis.yaml
        [--title "…"] [--agent "…"]

  --root <dir>    the .analysis folder to use (default: the nearest one up from here)

Exit code: 0 clean, 1 problems found, 2 usage error.`;

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  switch (args._[0]) {
    case "check": return check(args._[1]);
    case "where": return where(args);
    case "init": return init(args);
    case undefined: case "help": case "--help": case "-h":
      console.log(USAGE);
      return args._[0] ? 0 : 2;
    default:
      console.error(`unknown command '${args._[0]}'\n\n${USAGE}`);
      return 2;
  }
}

interface Args { _: string[]; [k: string]: string | string[] | undefined }

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) out[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
    else out._.push(a);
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
  for (const t of lens.byId.values()) {
    const r = await resolveTile(t, base);
    if (r.warning) warnings.push(r.warning);
    if (r.problem) problems.push(r.problem);
    else if (r.line) { ok++; lines.push(r.line); }
    warnings.push(...style(t));
  }

  const groups = lens.groups.length;
  console.log(`${problems.length ? red("✗") : green("✓")} ${file}`);
  console.log(dim(`  base ${base} · ${lens.byId.size} tiles · ${groups} groups`));
  for (const p of problems) console.log(`  ${red("✗")} ${p}`);
  for (const w of warnings) console.log(`  ${yellow("⚠")} ${w}`);
  for (const l of lines) console.log(`  ${green("✓")} ${l}`);
  console.log(`  ${ok} resolved, ${problems.length} problem${problems.length === 1 ? "" : "s"}, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}`);
  return problems.length;
}

async function resolveTile(t: Tile, base: string): Promise<{ line?: string; problem?: string; warning?: string }> {
  if (!t.path && !t.dbt) return {};
  const where = `${t.path ?? "dbt:" + t.dbt}${t.symbol ? " › " + t.symbol : ""}`;
  if (t.path && !inside(base, t.path)) return { problem: `${where}: outside ${base} — paths start at the folder holding .analysis` };
  const abs = t.path ? inside(base, t.path) : await dbtFile(base, t.dbt!);
  if (!abs) return { problem: `${where}: no dbt model, seed or macro named '${t.dbt}' under ${base}` };
  let text: string;
  try { text = await fs.readFile(abs, "utf8"); } catch { return { problem: `${where}: file not found (${abs})` }; }
  const fileLines = text.split(/\r?\n/);
  const lang = langOf(abs);
  let block: Block | undefined;
  let how = "";
  let warning: string | undefined;
  if (t.symbol) {
    block = findSymbol(text, lang, t.symbol);
    how = "symbol";
    if (!block) {
      const near = closest(t.symbol, outlineNames(outline(text, lang)));
      const hint = near.length ? `; did you mean ${near.join(", ")}?` : lang === "other" ? `; no parser for this file type — use range` : "";
      return { problem: `${where}: symbol not found${hint}` };
    }
  } else if (t.range) {
    if (t.range.end > fileLines.length) return { problem: `${where}: range ${t.range.start}-${t.range.end} is past the end (${fileLines.length} lines)` };
    block = { start: t.range.start - 1, end: t.range.end - 1 };
    how = "range";
    // Ask for a symbol only where the file has some to point at.
    const names = outlineNames(outline(text, lang));
    if (names.length) {
      warning = `${t.title}: located by range — a symbol survives edits; this file has ${names.slice(0, 6).join(", ")}${names.length > 6 ? ", …" : ""}`;
    }
  } else {
    return { line: `${"whole".padEnd(9)} ${where}  ${dim(`(${fileLines.length} lines)`)}` };
  }
  const first = fileLines[block.start].trim().slice(0, 48);
  const last = fileLines[block.end].trim().slice(0, 32);
  const span = `${block.start + 1}-${block.end + 1}`.padEnd(9);
  return { warning, line: `${span} ${where}${how === "range" ? dim(" (range)") : ""}  ${dim("| " + first + (block.end > block.start ? "  …  " + last : ""))}` };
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
  const hit = names.find((n) => (n === task || n.startsWith(task + "-")) && isDirSync(path.join(root, n)));
  return hit ? path.join(root, hit) : undefined;
}

async function where(args: Args): Promise<number> {
  const [, task, slug] = args._;
  if (!task) { console.error("usage: patchlens where <TASK-ID> [slug]"); return 2; }
  const root = analysisRoot(args);
  if (!root) { console.error("no .analysis folder here or above; pass --root"); return 2; }
  const existing = await taskFolder(root, task);
  if (existing) { console.log(path.join(existing, "lens")); return 0; }
  if (!slug) { console.error(`no folder for ${task} in ${root} yet; give a slug to see where it would go`); return 1; }
  console.log(path.join(root, `${task}-${slug}`, "lens") + "  (new)");
  return 0;
}

async function init(args: Args): Promise<number> {
  const [, task, slug] = args._;
  if (!task || !slug) { console.error("usage: patchlens init <TASK-ID> <slug> [--title …] [--agent …]"); return 2; }
  const root = analysisRoot(args);
  if (!root) { console.error("no .analysis folder here or above; pass --root"); return 2; }
  const folder = (await taskFolder(root, task)) ?? path.join(root, `${task}-${slug}`);
  const file = path.join(folder, "lens", "analysis.yaml");
  if (existsSync(file)) { console.error(`already there: ${file}`); return 1; }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const schemaPath = path.resolve(__dirname, "..", "schema", "lens.schema.json");
  const title = typeof args.title === "string" ? args.title : slug.replace(/-/g, " ");
  const agent = typeof args.agent === "string" ? args.agent : "";
  await fs.writeFile(file, skeleton(task, title, agent, schemaPath), "utf8");
  console.log(file);
  return 0;
}

function skeleton(task: string, title: string, agent: string, schemaPath: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return `# yaml-language-server: $schema=${schemaPath}
# A lens: the map of the code this task touches. Grow it during discovery —
# a tile as soon as a piece of code turns out to matter — and run
# \`patchlens check\` until it is clean. Rewrite the extract last.
version: 1
task: ${task}
title: ${JSON.stringify(title)}
created: ${today}
${agent ? `agent: ${JSON.stringify(agent)}\n` : ""}extract: |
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
