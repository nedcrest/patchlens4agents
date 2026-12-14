// A dbt model / seed / snapshot / macro file by its name. No `vscode` import:
// the extension and the CLI share it.

import * as fs from "node:fs/promises";
import * as path from "node:path";

const SKIP = new Set(["node_modules", ".git", "target", "dbt_packages", ".venv", "venv", "__pycache__", ".analysis", "logs", "dist"]);
/** Every file per name, in a stable order (sorted walk); models first. */
const dbtIndex = new Map<string, Promise<Map<string, string[]>>>();

const inModels = (f: string) => f.split(path.sep).includes("models");

async function index(base: string): Promise<Map<string, string[]>> {
  let idx = dbtIndex.get(base);
  if (!idx) dbtIndex.set(base, (idx = buildDbtIndex(base)));
  return idx;
}

/** A dbt model / seed / snapshot / macro file by its name. Models win over
 *  anything else with the same name. Built once per base, on first use. */
export async function dbtFile(base: string, name: string): Promise<string | undefined> {
  return (await index(base)).get(name)?.[0];
}

/** Every model file (under a `models` folder) with this name: more than one
 *  means `dbtFile` picked one of several, and the lens should say which. */
export async function dbtModels(base: string, name: string): Promise<string[]> {
  return ((await index(base)).get(name) ?? []).filter(inModels);
}

export function forgetDbtIndex(): void {
  dbtIndex.clear();
}

/** Folders a dbt project keeps its files in: a `.py` or `.sql` elsewhere (a
 *  DAG, a script) is not a dbt node (third audit, 3.2). */
const DBT_DIRS = new Set(["models", "seeds", "snapshots", "macros", "analyses", "tests"]);
const inDbtDir = (f: string) => f.split(path.sep).some((p) => DBT_DIRS.has(p));

async function buildDbtIndex(base: string): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  const seen = new Set<string>();
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 12) return;
    // Repositories under a base are often symlinks: followed, each real folder once (3.1).
    const real = await fs.realpath(dir).catch(() => dir);
    if (seen.has(real)) return;
    seen.add(real);
    let entries: import("node:fs").Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const isDir = e.isDirectory() || (e.isSymbolicLink() && (await fs.stat(path.join(dir, e.name)).catch(() => undefined))?.isDirectory());
      if (isDir) {
        if (!SKIP.has(e.name) && !e.name.startsWith(".")) await walk(path.join(dir, e.name), depth + 1);
      } else if (/\.(sql|py|csv)$/.test(e.name) && inDbtDir(path.relative(base, path.join(dir, e.name)))) {
        const key = e.name.replace(/\.(sql|py|csv)$/, "");
        found.set(key, [...(found.get(key) ?? []), path.join(dir, e.name)]);
      }
    }
  };
  await walk(base, 0);
  // Models first; otherwise the walk's (alphabetical) order.
  for (const [k, files] of found) found.set(k, [...files.filter(inModels), ...files.filter((f) => !inModels(f))]);
  return found;
}
