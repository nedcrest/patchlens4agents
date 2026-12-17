// Where he put the cards of a diagram (idea 41): per diagram, each card's
// offset from its automatic place, in lens/layout.json beside the lens — so
// the layout survives reopening the lens and restarting VS Code, and goes
// wherever the lens goes. Written by the tab; an agent may add an entry (a
// nudge from the automatic place) and keeps the ones he set.
//
// No `vscode` import: shared by the extension and the tests.

import * as fs from "node:fs/promises";
import * as path from "node:path";

export type Offsets = Record<string, { x: number; y: number }>;
export type Layouts = Record<string, Offsets>;

const FILE = "layout.json";
export const LAYOUT_FILE = FILE;

export async function readLayouts(lensDir: string): Promise<Layouts> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(lensDir, FILE), "utf8")) as unknown;
    return cleanLayouts(raw);
  } catch { return {}; }
}

/** Only well-formed entries: a hand-edited or torn file never breaks the tab. */
export function cleanLayouts(raw: unknown): Layouts {
  const out: Layouts = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, nodes] of Object.entries(raw as Record<string, unknown>)) {
    const o = cleanOffsets(nodes);
    if (o && Object.keys(o).length) out[key] = o;
  }
  return out;
}

export function cleanOffsets(nodes: unknown): Offsets | undefined {
  if (!nodes || typeof nodes !== "object") return undefined;
  const o: Offsets = {};
  for (const [id, p] of Object.entries(nodes as Record<string, unknown>).slice(0, 1000)) {
    const q = p as { x?: unknown; y?: unknown };
    const x = Number(q?.x), y = Number(q?.y);
    if (id.length <= 500 && Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e5 && Math.abs(y) < 1e5) o[id] = { x: Math.round(x), y: Math.round(y) };
  }
  return o;
}

/** One diagram's layout; none (null) = back to the automatic one. */
export async function writeLayout(lensDir: string, key: string, nodes: Offsets | null): Promise<void> {
  const all = await readLayouts(lensDir);
  if (nodes && Object.keys(nodes).length) all[key] = nodes;
  else delete all[key];
  await fs.writeFile(path.join(lensDir, FILE), JSON.stringify(all, null, 1) + "\n", "utf8");
}
