// Installing the agent's half from the extension (IDEAS 10, 2026-12-22).
//
// The Marketplace installs only the extension; an agent needs the `patchlens`
// command and the skill too. Both ship inside the extension: this puts a
// small `patchlens` script on the PATH that runs the installed extension's
// dist/patchlens.js, and copies the skill where Claude Code reads skills.
// The script points at one extension folder, so it is rewritten on every
// update — the CLI is then always the extension's own build.
//
// Only files this wrote are ever replaced: each carries MARK. A `patchlens`
// or a skill that is someone's own (a symlink into a checkout, another
// install) is left alone, and the caller is told so.

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";

export const MARK = "written by the PatchLens extension";
/** The file in a copied skill folder that says the copy is ours, and from which version. */
const SKILL_MARK = ".patchlens-installed";

export type Outcome = "installed" | "updated" | "same" | "theirs";

export interface SetupPaths {
  /** The installed extension's folder (holds dist/ and skill/). */
  ext: string;
  home: string;
  platform: NodeJS.Platform;
}

export function binDir(p: SetupPaths): string { return path.join(p.home, ".local", "bin"); }
export function cliFile(p: SetupPaths): string {
  return path.join(binDir(p), p.platform === "win32" ? "patchlens.cmd" : "patchlens");
}
export function skillDir(p: SetupPaths): string { return path.join(p.home, ".claude", "skills", "lens"); }

function cliText(p: SetupPaths): string {
  const js = path.join(p.ext, "dist", "patchlens.js");
  return p.platform === "win32"
    ? `@echo off\r\nrem ${MARK}\r\nnode "${js}" %*\r\n`
    // node from PATH, as the CLI's own #!/usr/bin/env node would.
    : `#!/bin/sh\n# ${MARK}; reinstalled on every update.\nexec node '${js.replace(/'/g, `'\\''`)}' "$@"\n`;
}

/** Ours means: a plain file (not a link) that carries MARK. */
function ours(file: string): boolean {
  try {
    if (lstatSync(file).isSymbolicLink()) return false;
    return readFileSync(file, "utf8").includes(MARK);
  } catch { return false; }
}

const exists = (f: string): boolean => { try { lstatSync(f); return true; } catch { return false; } };

export function installCli(p: SetupPaths): Outcome {
  const file = cliFile(p);
  const text = cliText(p);
  const had = exists(file);
  if (had && !ours(file)) return "theirs";
  if (had && readFileSync(file, "utf8") === text) return "same";
  mkdirSync(binDir(p), { recursive: true });
  writeFileSync(file, text, { mode: 0o755 });
  return had ? "updated" : "installed";
}

export function installSkill(p: SetupPaths, version: string): Outcome {
  const dir = skillDir(p);
  const mark = path.join(dir, SKILL_MARK);
  const had = exists(dir);
  if (had && (lstatSync(dir).isSymbolicLink() || !existsSync(mark) || !readFileSync(mark, "utf8").includes(MARK))) return "theirs";
  const stamp = `${MARK}\nversion ${version}\nfrom ${path.join(p.ext, "skill", "lens")}\n`;
  if (had && readFileSync(mark, "utf8") === stamp) return "same";
  if (had) rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.dirname(dir), { recursive: true });
  cpSync(path.join(p.ext, "skill", "lens"), dir, { recursive: true });
  writeFileSync(mark, stamp);
  return had ? "updated" : "installed";
}

/** After an update: rewrite only what this installed before; never install anew. */
export function refreshInstalled(p: SetupPaths, version: string): { cli?: Outcome; skill?: Outcome } {
  const out: { cli?: Outcome; skill?: Outcome } = {};
  if (ours(cliFile(p))) out.cli = installCli(p);
  if (existsSync(path.join(skillDir(p), SKILL_MARK))) out.skill = installSkill(p, version);
  return out;
}

/** Whether a `patchlens` is anywhere on this PATH (ours or not). */
export function onPath(envPath: string | undefined, platform: NodeJS.Platform): string | undefined {
  const names = platform === "win32" ? ["patchlens.cmd", "patchlens.exe", "patchlens"] : ["patchlens"];
  for (const d of (envPath ?? "").split(path.delimiter).filter(Boolean)) {
    for (const n of names) if (exists(path.join(d, n))) return path.join(d, n);
  }
  return undefined;
}

export function binOnPath(p: SetupPaths, envPath: string | undefined): boolean {
  const want = path.resolve(binDir(p));
  return (envPath ?? "").split(path.delimiter).some((d) => d && path.resolve(d) === want);
}

/**
 * Where a new lens's schema line points. From a checkout: the schema beside
 * it. From an installed extension (…/<publisher>.patchlens4agents-<version>/dist): that
 * folder goes away with the next update, so the published schema instead.
 */
export function schemaRef(dir: string): string {
  // <publisher>.patchlens4agents-<version>[-<platform>], whatever the extensions folder is called.
  if (/[\\/][^\\/]+\.patchlens4agents-\d[^\\/]*[\\/]dist$/i.test(path.resolve(dir))) {
    return "https://raw.githubusercontent.com/nedcrest/patchlens4agents/main/schema/lens.schema.json";
  }
  return path.resolve(dir, "..", "schema", "lens.schema.json");
}
