// From a tile to its file and its lines — the one implementation the CLI and
// the extension share, so "check passed" means "the tab finds it" by
// construction. No `vscode` import: the extension adds only the language
// server's answer (`fromServer`), which a CLI does not have.

import * as path from "node:path";
import type { Tile } from "../lens";
import { dbtFile } from "./dbt";
import { inside } from "./paths";
import { closest, findSymbol, langOf, outline, outlineNames, type Block } from "./symbols";

export type Via = "language server" | "parsing" | "range" | "whole file";

export interface TileFile {
  /** Absolute path. */
  file: string;
  /** As shown to people: relative to the base. */
  shown: string;
}

export interface Resolved {
  /** 0-based inclusive; undefined means the whole file. */
  block?: Block;
  via: Via;
  /** Something is wrong; `block` is still the best guess to show. */
  problem?: string;
  /** Not wrong, could be better (a range where a symbol exists). */
  warning?: string;
}

/** The file a tile names, inside the base, or why there is none. */
export async function tileFile(base: string, tile: Tile): Promise<TileFile | { problem: string }> {
  if (tile.path) {
    const file = inside(base, tile.path);
    if (!file) return { problem: `${tile.path}: outside ${base} — paths start at the folder holding .analysis` };
    return { file, shown: tile.path };
  }
  if (tile.dbt) {
    const file = await dbtFile(base, tile.dbt);
    if (!file) return { problem: `dbt '${tile.dbt}': no model, seed or macro with that name under ${base}` };
    return { file, shown: path.relative(base, file) };
  }
  return { problem: "no path" };
}

/**
 * The block of a tile in its file's text. Order of trust: the language server
 * (when the caller has its answer), our own parsing, the tile's range, the
 * whole file. A symbol that is not found is a problem, with the closest names;
 * a range past the end is a problem, clamped.
 */
export function resolveInText(text: string, at: TileFile, tile: Tile, fromServer?: Block): Resolved {
  const lines = text.split(/\r?\n/);
  const last = lines.length - 1;
  const lang = langOf(at.file);
  const names = () => outlineNames(outline(text, lang));

  const range = (): { block?: Block; problem?: string } => {
    if (!tile.range) return {};
    const block = { start: clamp(tile.range.start - 1, 0, last), end: clamp(tile.range.end - 1, 0, last) };
    const past = tile.range.end > lines.length
      ? `range ${tile.range.start}-${tile.range.end} is past the end of ${at.shown} (${lines.length} lines)` : undefined;
    return { block, problem: past };
  };

  if (tile.symbol) {
    if (fromServer) return { block: fromServer, via: "language server" };
    const parsed = findSymbol(text, lang, tile.symbol);
    if (parsed) return { block: parsed, via: "parsing" };
    const near = closest(tile.symbol, names());
    const hint = near.length ? `; did you mean ${near.join(", ")}?` : lang === "other" ? "; no parser for this file type — use range" : "";
    const problem = `${at.shown} › ${tile.symbol}: symbol not found${hint}`;
    const r = range();
    return r.block ? { block: r.block, via: "range", problem } : { via: "whole file", problem };
  }
  if (tile.range) {
    const r = range();
    // Ask for a symbol only where the file has some to point at.
    const has = names();
    const warning = has.length
      ? `${tile.title}: located by range — a symbol survives edits; this file has ${has.slice(0, 6).join(", ")}${has.length > 6 ? ", …" : ""}`
      : undefined;
    return { block: r.block, via: "range", problem: r.problem, warning };
  }
  return { via: "whole file" };
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
