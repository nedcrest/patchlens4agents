// From a tile to the lines it is about.
//
// Order of trust: the language server (it knows the language properly), then
// our own parsing (resolve/symbols.ts), then the tile's `range`, then the whole
// file. Which one answered is reported, so the tab can say "found by parsing"
// and a wrong guess is visible rather than silent.

import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import type { Tile } from "../lens";
import { findSymbol, langOf, type Block } from "./symbols";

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
  const file = tile.path ? path.join(base, tile.path) : tile.dbt ? await dbtFile(base, tile.dbt) : undefined;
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

// ─────────────────────────────── dbt ───────────────────────────────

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
