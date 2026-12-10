// From a tile to the lines it is about.
//
// Order of trust: the language server (it knows the language properly), then
// our own parsing (resolve/symbols.ts), then the tile's `range`, then the whole
// file. Which one answered is reported, so the tab can say "found by parsing"
// and a wrong guess is visible rather than silent.

import * as path from "node:path";
import * as vscode from "vscode";
import type { Tile } from "../lens";
import { dbtFile } from "./dbt";
import { inside } from "./paths";
import { findSymbol, langOf, type Block } from "./symbols";

export { dbtFile, forgetDbtIndex } from "./dbt";

export type Via = "language server" | "parsing" | "range" | "whole file";

export interface Located {
  uri: vscode.Uri;
  doc: vscode.TextDocument;
  /** 0-based inclusive lines; undefined means the whole file. */
  block?: Block;
  via: Via;
  /** Path as shown: relative to the lens base. */
  shown: string;
  problem?: string;
}

const LSP_WAIT_MS = 2500;

export async function locate(tile: Tile, base: string): Promise<Located | { problem: string }> {
  if (tile.path && !inside(base, tile.path)) return { problem: `${tile.path}: outside ${base} — paths start at the folder holding .analysis` };
  const file = tile.path ? inside(base, tile.path) : tile.dbt ? await dbtFile(base, tile.dbt) : undefined;
  if (!file) return { problem: tile.dbt ? `dbt '${tile.dbt}': no file with that name under ${base}` : "no path" };
  const uri = vscode.Uri.file(file);
  let doc: vscode.TextDocument;
  try {
    doc = await vscode.workspace.openTextDocument(uri);
  } catch {
    return { problem: `${path.relative(base, file)}: file not found` };
  }
  const shown = path.relative(base, file);
  const last = doc.lineCount - 1;
  const fromRange = (): Block | undefined =>
    tile.range ? { start: clamp(tile.range.start - 1, 0, last), end: clamp(tile.range.end - 1, 0, last) } : undefined;

  if (tile.symbol) {
    const lsp = await fromLanguageServer(uri, tile.symbol);
    if (lsp) return { uri, doc, block: lsp, via: "language server", shown };
    const parsed = findSymbol(doc.getText(), langOf(file), tile.symbol);
    if (parsed) return { uri, doc, block: parsed, via: "parsing", shown };
    const r = fromRange();
    const problem = `symbol '${tile.symbol}' not found in ${shown}`;
    return r ? { uri, doc, block: r, via: "range", shown, problem } : { uri, doc, via: "whole file", shown, problem };
  }
  const r = fromRange();
  return r ? { uri, doc, block: r, via: "range", shown } : { uri, doc, via: "whole file", shown };
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

// ─────────────────────────── language server ───────────────────────────

async function fromLanguageServer(uri: vscode.Uri, symbol: string): Promise<Block | undefined> {
  const ask = vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>(
    "vscode.executeDocumentSymbolProvider", uri);
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), LSP_WAIT_MS));
  let syms: (vscode.DocumentSymbol | vscode.SymbolInformation)[] | undefined;
  try { syms = await Promise.race([ask, timeout]); } catch { return undefined; }
  if (!syms?.length) return undefined;
  const parts = symbol.split(".").map(clean).filter(Boolean);
  const range = "children" in syms[0]
    ? matchTree(syms as vscode.DocumentSymbol[], parts)
    : matchFlat(syms as vscode.SymbolInformation[], parts);
  return range ? { start: range.start.line, end: range.end.line } : undefined;
}

/** `login(user: String)` → `login`; `"orders"` → `orders`. */
const clean = (s: string) => s.replace(/\(.*$/s, "").replace(/^["'`]|["'`]$/g, "").trim();

function matchTree(syms: vscode.DocumentSymbol[], parts: string[]): vscode.Range | undefined {
  let level = syms;
  let hit: vscode.DocumentSymbol | undefined;
  for (const p of parts) {
    hit = level.find((s) => clean(s.name) === p);
    if (!hit) return undefined;
    level = hit.children;
  }
  return hit?.range;
}

function matchFlat(syms: vscode.SymbolInformation[], parts: string[]): vscode.Range | undefined {
  const name = parts[parts.length - 1];
  const parent = parts[parts.length - 2];
  const hit = syms.find((s) => clean(s.name) === name && (!parent || clean(s.containerName ?? "").endsWith(parent)));
  return hit?.location.range;
}
