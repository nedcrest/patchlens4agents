// Where a new `.analysis` goes when there is none yet (IDEAS 34, his choice
// 2026-12-14). A lens's paths start at the folder that holds `.analysis`, so it
// must sit beside the code — never in some unrelated folder. Two places:
//
//   repo    <repository>/.analysis, listed in .git/info/exclude so git never
//           sees it (and the agent never commits a lens or an approval)
//   beside  <folder above the repository>/.analysis, one for several
//           repositories (his own layout: ~/src/.analysis)
//
// The choice lives in ~/.config/patchlens/config.json, read by the extension
// (which asks once) and the CLI (`patchlens place`, and `init`, which creates
// the folder). An existing `.analysis` up from the cwd always wins.
//
// No vscode import: the extension and the CLI share it.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";

export type Place = "repo" | "beside";
export const PLACES: Place[] = ["repo", "beside"];

export function configFile(): string {
  if (process.env.PATCHLENS_CONFIG) return process.env.PATCHLENS_CONFIG;
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "patchlens", "config.json");
}

async function readConfig(): Promise<Record<string, unknown>> {
  try { return JSON.parse(await fs.readFile(configFile(), "utf8")) as Record<string, unknown>; } catch { return {}; }
}

export async function readPlace(): Promise<Place | undefined> {
  const p = (await readConfig()).place;
  return PLACES.includes(p as Place) ? (p as Place) : undefined;
}

export async function writePlace(place: Place): Promise<void> {
  const file = configFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ ...(await readConfig()), place }, null, 2) + "\n", "utf8");
}

const git = async (cwd: string, args: string[]): Promise<string | undefined> => {
  try { return (await promisify(execFile)("git", ["-C", cwd, ...args])).stdout.trim(); } catch { return undefined; }
};

/** Where `.analysis` would go for `cwd` under `place`, and the exclude file to list it in. */
export async function placeFor(cwd: string, place: Place): Promise<{ root: string; exclude?: string } | { problem: string }> {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!top) return { problem: "not inside a git repository: run it in one of the task's repositories, or pass --root" };
  if (place === "beside") return { root: path.join(path.dirname(top), ".analysis") };
  const ex = await git(cwd, ["rev-parse", "--git-path", "info/exclude"]);
  return { root: path.join(top, ".analysis"), exclude: ex ? path.resolve(cwd, ex) : undefined };
}

/** Creates the `.analysis` folder (and the exclude line); says what it did. */
export async function makeAnalysis(at: { root: string; exclude?: string }): Promise<string[]> {
  const did: string[] = [];
  if (!existsSync(at.root)) { await fs.mkdir(at.root, { recursive: true }); did.push(`created ${at.root}`); }
  if (at.exclude) {
    const text = await fs.readFile(at.exclude, "utf8").catch(() => "");
    if (!text.split("\n").some((l) => /^\/?\.analysis\/?$/.test(l.trim()))) {
      await fs.mkdir(path.dirname(at.exclude), { recursive: true });
      await fs.appendFile(at.exclude, `${text && !text.endsWith("\n") ? "\n" : ""}.analysis/\n`, "utf8");
      did.push(`added .analysis/ to ${at.exclude} — git will not see it`);
    }
  }
  return did;
}
