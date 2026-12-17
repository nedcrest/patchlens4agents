// Whether the task's pull request is already open on the remote (idea 39).
// The PR approval is for opening it; once it is open, later commits do not
// make that approval "outdated" — the PR simply exists, and the tab says so.
//
// Two ways to know: GitHub's `gh` for the branch, when it is installed and
// signed in; else lens/pr.json, which the agent writes with `patchlens
// pr-opened <url>` right after opening it — so it works off GitHub too.
//
// No `vscode` import: shared by the CLI and the extension.

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export interface OpenPr {
  url: string;
  number?: number;
  state: "open" | "merged" | "closed";
  draft?: boolean;
  /** Where we learned it: GitHub, or the agent's record in the lens. */
  via: "gh" | "lens";
}

const FILE = "pr.json";

/** The agent's record that it opened the PR — from which branch: a PR of an
 *  earlier branch of the task must not stand for a new one (fifth audit, F4). */
export async function recordPr(lensDir: string, url: string, branch = ""): Promise<void> {
  const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]) || undefined;
  await fs.writeFile(path.join(lensDir, FILE), JSON.stringify({ url, ...(number ? { number } : {}), ...(branch ? { branch } : {}), at: new Date().toISOString() }) + "\n", "utf8");
}

async function recorded(lensDir: string, branch: string): Promise<OpenPr | undefined> {
  try {
    const x = JSON.parse(await fs.readFile(path.join(lensDir, FILE), "utf8")) as { url?: unknown; number?: unknown; branch?: unknown };
    if (typeof x.url !== "string" || !x.url) return undefined;
    if (typeof x.branch === "string" && x.branch && branch && x.branch !== branch) return undefined;
    return { url: x.url, number: typeof x.number === "number" ? x.number : undefined, state: "open", via: "lens" };
  } catch { return undefined; }
}

export type GhRun = (args: string[], cwd: string) => Promise<string | undefined>;

const ghRun: GhRun = (args, cwd) => new Promise((resolve) => {
  execFile("gh", args, { cwd, timeout: 6000 }, (err, stdout) => resolve(err ? undefined : stdout));
});

/** gh answers slowly and the tab redraws often: one question a minute per branch. */
const cache = new Map<string, { at: number; v: OpenPr | undefined }>();
const TTL = 60_000;

/** `branch`: the task's own branch, or "" when the repository stands on
 *  another one — then only the lens's own record (pr.json) counts. */
export async function openPr(lensDir: string, repoDir: string, branch: string, run: GhRun = ghRun, now = Date.now()): Promise<OpenPr | undefined> {
  if (branch && branch !== "HEAD") {
    const key = `${repoDir}\0${branch}`;
    const hit = cache.get(key);
    let v: OpenPr | undefined;
    if (hit && now - hit.at < TTL) v = hit.v;
    else {
      const out = await run(["pr", "view", branch, "--json", "number,url,state,isDraft"], repoDir);
      v = parseGh(out);
      cache.set(key, { at: now, v });
    }
    if (v) return v;
  }
  return recorded(lensDir, branch);
}

export function parseGh(out: string | undefined): OpenPr | undefined {
  if (!out) return undefined;
  try {
    const x = JSON.parse(out) as { number?: unknown; url?: unknown; state?: unknown; isDraft?: unknown };
    if (typeof x.url !== "string") return undefined;
    const st = String(x.state ?? "").toLowerCase();
    return {
      url: x.url, number: typeof x.number === "number" ? x.number : undefined,
      state: st === "merged" ? "merged" : st === "closed" ? "closed" : "open",
      draft: x.isDraft === true, via: "gh",
    };
  } catch { return undefined; }
}

/** Forget what gh said, e.g. when he asks the tab to look again. */
export function forgetPrs(): void { cache.clear(); }
