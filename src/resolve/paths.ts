// Every file a lens names must sit inside the base folder (the one holding
// .analysis). A lens is written by an agent; without this, `path:
// ../../.ssh/id_rsa` would be read by `check`, shown in the tab and opened in
// the editor.

import * as path from "node:path";

/** The absolute path of `rel` under `base`, or undefined if it leaves `base`. */
export function inside(base: string, rel: string): string | undefined {
  const abs = path.resolve(base, rel);
  const r = path.relative(base, abs);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)) ? abs : undefined;
}

/**
 * The base of a lens file: the parent of the nearest `.analysis` above it, on
 * the path as given (a symlinked `.analysis` keeps its logical place).
 * Falls back to three folders up (`<base>/.analysis/<task>/lens/<file>`).
 */
export function baseOfLens(file: string): string {
  for (let dir = path.dirname(file); path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    if (path.basename(dir) === ".analysis") return path.dirname(dir);
  }
  return path.resolve(path.dirname(file), "..", "..");
}
