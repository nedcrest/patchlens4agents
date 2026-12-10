// Where lenses are, on disk.
//
// A lens lives in <base>/.analysis/<TASK-ID>-<slug>/lens/*.{yaml,json}; <base>
// is the folder that holds the repositories (~/src) or a single repository.
// The open workspace is usually one repository, so both the workspace folder
// and its parent are looked at, plus any folders the user adds in settings.

import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { isLensFile, parseLens } from "./lens";

export interface LensFile {
  uri: vscode.Uri;
  /** The folder paths inside the lens start from: the parent of `.analysis`. */
  base: string;
  /** `.analysis` folder it was found in. */
  root: string;
  /** Task folder name: `SHOP-1234-short-slug`. */
  taskDir: string;
  /** File name without `.json`: `analysis`. */
  kind: string;
  title: string;
  task?: string;
  broken?: string;
}

/** Every `.analysis` folder to look in, existing ones only, without repeats. */
export async function analysisRoots(): Promise<string[]> {
  const wanted: string[] = [];
  for (const f of vscode.workspace.workspaceFolders ?? []) {
    if (f.uri.scheme !== "file") continue;
    wanted.push(path.join(f.uri.fsPath, ".analysis"), path.join(path.dirname(f.uri.fsPath), ".analysis"));
  }
  for (const p of vscode.workspace.getConfiguration("patchlens").get<string[]>("analysisRoots") ?? []) {
    const abs = expandHome(p);
    wanted.push(path.basename(abs) === ".analysis" ? abs : path.join(abs, ".analysis"));
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of wanted) {
    const key = path.resolve(w);
    if (seen.has(key)) continue;
    seen.add(key);
    if (await isDir(key)) out.push(key);
  }
  return out;
}

export async function findLenses(): Promise<LensFile[]> {
  const out: LensFile[] = [];
  for (const root of await analysisRoots()) {
    for (const taskDir of (await readdir(root)).sort()) {
      const lensDir = path.join(root, taskDir, "lens");
      for (const f of (await readdir(lensDir)).filter(isLensFile).sort()) {
        out.push(await describe(path.join(lensDir, f), root, taskDir));
      }
    }
  }
  return out;
}

async function describe(file: string, root: string, taskDir: string): Promise<LensFile> {
  const base: LensFile = {
    uri: vscode.Uri.file(file), base: path.dirname(root), root, taskDir,
    kind: path.basename(file).replace(/\.(json|ya?ml)$/i, ""), title: taskDir,
  };
  try {
    const lens = parseLens(await fs.readFile(file, "utf8"), file);
    return { ...base, title: lens.title, task: lens.task };
  } catch (e) {
    return { ...base, broken: String((e as Error).message ?? e) };
  }
}

export function expandHome(p: string): string {
  return p.startsWith("~") ? path.join(process.env.HOME ?? "", p.slice(1)) : p;
}

async function isDir(p: string): Promise<boolean> {
  try { return (await fs.stat(p)).isDirectory(); } catch { return false; }
}

async function readdir(p: string): Promise<string[]> {
  try { return await fs.readdir(p); } catch { return []; }
}
