// A dbt model / seed / snapshot / macro file by its name. No `vscode` import:
// the extension and the CLI share it.

import * as fs from "node:fs/promises";
import * as path from "node:path";

const SKIP = new Set(["node_modules", ".git", "target", "dbt_packages", ".venv", "venv", "__pycache__", ".analysis", "logs", "dist"]);
const dbtIndex = new Map<string, Promise<Map<string, string>>>();

/** A dbt model / seed / snapshot / macro file by its name. Models win over
 *  anything else with the same name. Built once per base, on first use. */
export async function dbtFile(base: string, name: string): Promise<string | undefined> {
  let idx = dbtIndex.get(base);
  if (!idx) dbtIndex.set(base, (idx = buildDbtIndex(base)));
  return (await idx).get(name);
}

export function forgetDbtIndex(): void {
  dbtIndex.clear();
}

async function buildDbtIndex(base: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 12) return;
    let entries: import("node:fs").Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith(".")) await walk(path.join(dir, e.name), depth + 1);
      } else if (/\.(sql|py|csv)$/.test(e.name)) {
        const full = path.join(dir, e.name);
        const key = e.name.replace(/\.(sql|py|csv)$/, "");
        const prev = found.get(key);
        if (!prev || (!prev.includes(`${path.sep}models${path.sep}`) && full.includes(`${path.sep}models${path.sep}`))) {
          found.set(key, full);
        }
      }
    }
  };
  await walk(base, 0);
  return found;
}
