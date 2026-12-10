// The language server's symbols for a file, asked once and never waited on
// for long: a server still starting (Python's takes seconds) must not hold up
// the tab — our own parsing answers instead.

import * as vscode from "vscode";

const WAIT_MS = 2500;

export type ServerSymbols = vscode.DocumentSymbol[] | vscode.SymbolInformation[];

export async function serverSymbols(uri: vscode.Uri): Promise<ServerSymbols | undefined> {
  const ask = vscode.commands.executeCommand<ServerSymbols>("vscode.executeDocumentSymbolProvider", uri);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), WAIT_MS); });
  try {
    const syms = await Promise.race([ask, late]);
    return syms?.length ? syms : undefined;
  } catch {
    return undefined;   // no server for this file type
  } finally {
    clearTimeout(timer);
  }
}

/** Hierarchical symbols (DocumentSymbol) rather than the older flat list. */
export const isTree = (s: ServerSymbols): s is vscode.DocumentSymbol[] => "children" in s[0];
