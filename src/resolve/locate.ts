// From a tile to the lines it is about, in the extension: the shared core
// (resolve.ts) plus the language server, which only the editor has.

import * as vscode from "vscode";
import type { Tile } from "../lens";
import { resolveInText, tileFile, type Via } from "./resolve";
import type { Block } from "./symbols";

export { forgetDbtIndex } from "./dbt";
export type { Via } from "./resolve";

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
  const at = await tileFile(base, tile);
  if ("problem" in at) return at;
  const uri = vscode.Uri.file(at.file);
  let doc: vscode.TextDocument;
  try {
    doc = await vscode.workspace.openTextDocument(uri);
  } catch {
    return { problem: `${at.shown}: file not found` };
  }
  const fromServer = tile.symbol ? await fromLanguageServer(uri, tile.symbol) : undefined;
  const r = resolveInText(doc.getText(), at, tile, fromServer);
  return { uri, doc, block: r.block, via: r.via, shown: at.shown, problem: r.problem };
}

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
