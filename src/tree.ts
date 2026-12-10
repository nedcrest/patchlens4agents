// What the tree view needs from disk: a folder's entries, and a file's outline.
//
// Both are asked for lazily, one folder or file at a time, as the user opens
// them — the base folder may be ~/src with every repository in it.

import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import { inside } from "./resolve/paths";
import { langOf, outline, type OutlineNode } from "./resolve/symbols";

export interface Entry { name: string; dir: boolean }

/** Folders nobody reads code in. Hidden folders are skipped as well. */
const SKIP = new Set(["node_modules", "__pycache__", "dist", "build", "target", "dbt_packages", "venv", "logs", "site-packages"]);

export async function listDir(base: string, rel: string): Promise<Entry[]> {
  const abs = inside(base, rel);
  if (!abs) return [];
  let entries: import("node:fs").Dirent[];
  try { entries = await fs.readdir(abs, { withFileTypes: true }); } catch { return []; }
  const out: Entry[] = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    let dir = e.isDirectory();
    let file = e.isFile();
    if (e.isSymbolicLink()) {
      // Repos in ~/src are often symlinks; follow them for what they point at.
      const st = await fs.stat(`${abs}/${e.name}`).catch(() => undefined);
      dir = !!st?.isDirectory();
      file = !!st?.isFile();
    }
    if ((dir && !SKIP.has(e.name)) || file) out.push({ name: e.name, dir });
  }
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

const LSP_WAIT_MS = 2500;

/** The language server's outline when it has one, our own parsing otherwise. */
export async function fileOutline(base: string, rel: string): Promise<{ nodes: OutlineNode[]; via: string }> {
  const abs = inside(base, rel);
  if (!abs) return { nodes: [], via: "none" };
  const uri = vscode.Uri.file(abs);
  try {
    const ask = vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>(
      "vscode.executeDocumentSymbolProvider", uri);
    const syms = await Promise.race([ask, new Promise<undefined>((r) => setTimeout(() => r(undefined), LSP_WAIT_MS))]);
    if (syms?.length && "children" in syms[0]) {
      return { nodes: (syms as vscode.DocumentSymbol[]).map((s) => fromLsp(s, undefined)).filter(keep), via: "language server" };
    }
  } catch { /* no server for this file: parse it ourselves */ }
  let text: string;
  try { text = await fs.readFile(abs, "utf8"); } catch { return { nodes: [], via: "none" }; }
  return { nodes: outline(text, langOf(rel)), via: "parsing" };
}

function fromLsp(s: vscode.DocumentSymbol, parent: vscode.DocumentSymbol | undefined): OutlineNode {
  const K = vscode.SymbolKind;
  const kind: OutlineNode["kind"] =
    s.kind === K.Class || s.kind === K.Interface || s.kind === K.Struct || s.kind === K.Enum || s.kind === K.Object ? "class"
    : s.kind === K.Method || ((s.kind === K.Function) && parent && parent.kind === K.Class) ? "method"
    : s.kind === K.Function || s.kind === K.Constructor ? "function"
    : s.kind === K.Constant ? "constant"
    : s.kind === K.Module || s.kind === K.Namespace || s.kind === K.Package ? "block"
    : s.kind === K.Variable || s.kind === K.Field || s.kind === K.Property ? "item"
    : "block";
  return {
    name: s.name.replace(/\(.*$/s, "").trim(),
    kind,
    start: s.range.start.line,
    end: s.range.end.line,
    // Locals inside functions are noise in a project tree.
    children: kind === "function" || kind === "method" ? [] : s.children.map((c) => fromLsp(c, s)).filter(keep),
  };
}

/** Module-level variables crowd a tree; keep constants (UPPER_CASE) only. */
const keep = (n: OutlineNode) => n.kind !== "item" || /^[A-Z][A-Z0-9_]*$/.test(n.name);

