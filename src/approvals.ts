// Approvals: he approves in the tab, the agent acts (decided 2026-12-10:
// «схвалює юзер, пушить агент»). The tab appends a line to
// lens/approvals.jsonl; the agent asks `patchlens approved push|pr` before it
// pushes or opens the PR. PatchLens itself never pushes.
//
// An approval names exactly what it approves: each repository's HEAD at the
// moment he pressed the button. A commit after that makes it stale — he
// approved what he saw, not what came later.
//
// No `vscode` import: shared by the CLI and the extension.

import * as fs from "node:fs/promises";
import * as path from "node:path";

export type ApprovalKind = "commit" | "push" | "pr";

export interface Approval {
  kind: ApprovalKind;
  /** ISO time. */
  at: string;
  /** Repository folder under the base ("" = the base) → its HEAD when approved. */
  heads: Record<string, string>;
  /** The commits he saw, short shas, for the record. */
  commits: string[];
  /** For "pr": the PR text he approved, as it was. */
  text?: string;
  /** For "commit": each repository's staged state — what he saw staged. */
  index?: Record<string, string>;
  /** The PatchLens build of the tab that recorded it (src/build.ts). */
  build?: string;
  /** How `index` was computed. An approval from an older PatchLens (git
   *  write-tree) cannot be compared with today's hash — it says so instead of
   *  claiming the staging changed. */
  indexKind?: "ls-files-sha1";
  /** He pressed "Reject" instead (IDEAS 38): the line records what he saw
   *  and why he said no. The agent does not act; it reworks, and he approves
   *  again — a rejection holds until a later approval. */
  rejected?: { reason: string };
}

export const INDEX_KIND = "ls-files-sha1" as const;

const FILE = "approvals.jsonl";

export async function readApprovals(lensDir: string): Promise<Approval[]> {
  let text = "";
  try { text = await fs.readFile(path.join(lensDir, FILE), "utf8"); } catch { return []; }
  const out: Approval[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const a = JSON.parse(line) as Approval;
      if ((a.kind === "commit" || a.kind === "push" || a.kind === "pr") && a.heads && typeof a.heads === "object") out.push(a);
    } catch { /* a torn line from a crash: skip it */ }
  }
  return out;
}

/** Append one approval. JSON lines, so a second writer never rewrites the file. */
export async function addApproval(lensDir: string, a: Approval): Promise<void> {
  await fs.appendFile(path.join(lensDir, FILE), JSON.stringify(a) + "\n", "utf8");
}

export interface Verdict {
  ok: boolean; why: string; approval?: Approval;
  /** The latest word on this stage was "Reject": his reason. */
  rejected?: string;
}

/**
 * Whether the latest approval of a kind still holds for these HEADs: every
 * repository approved is still at the HEAD seen then, and no repository of
 * the task has moved on since. The reasons read the same to the agent (CLI)
 * and to the user (the tab), so they name no one.
 */
export function judge(
  approvals: Approval[], kind: ApprovalKind, heads: Record<string, string>,
  now: { index?: Record<string, string>; text?: string } = {},
): Verdict {
  const latest = approvals.filter((a) => a.kind === kind).pop();
  if (!latest) return { ok: false, why: `not approved: "Approve ${kind}" has not been pressed in the lens yet` };
  // His last word was no: nothing he saw before it is approved, whatever moved since.
  if (latest.rejected) return { ok: false, why: `rejected: ${latest.rejected.reason}`, approval: latest, rejected: latest.rejected.reason };
  // Nothing to compare is never "ok": with no repository found, every old
  // approval would hold forever.
  if (!Object.keys(heads).length) return { ok: false, why: "no repository found for this lens — nothing to judge the approval against", approval: latest };
  // A repository in what he approved that is not found now (a git error, a
  // listing too big, removed from repos:) is stale — never skipped (G4).
  for (const repo of Object.keys(latest.heads)) {
    if (!(repo in heads)) return { ok: false, why: `stale: ${repo || "the repository"} was part of the approval and is not found now`, approval: latest };
  }
  for (const [repo, head] of Object.entries(heads)) {
    const seen = latest.heads[repo];
    const name = repo || "the repository";
    if (!seen) return { ok: false, why: `stale: ${name} was not part of the approval`, approval: latest };
    if (!head.startsWith(seen) && !seen.startsWith(head)) {
      return { ok: false, why: `stale: ${name} moved on after the approval (approved ${seen.slice(0, 7)}, now ${head.slice(0, 7)})`, approval: latest };
    }
  }
  // A commit approval is for exactly what was staged; a PR approval for
  // exactly the text he read.
  if (kind === "commit" && now.index) {
    if (latest.indexKind !== INDEX_KIND) {
      return { ok: false, why: "recorded by an older PatchLens, which saw the staging differently — reload the window and approve again", approval: latest };
    }
    for (const repo of Object.keys(latest.index ?? {})) {
      if (!(repo in now.index)) return { ok: false, why: `stale: the staging of ${repo || "the repository"} cannot be read now`, approval: latest };
    }
    for (const [repo, tree] of Object.entries(now.index)) {
      if (latest.index?.[repo] !== tree) return { ok: false, why: `stale: what is staged in ${repo || "the repository"} changed after the approval`, approval: latest };
    }
  }
  if (kind === "pr") {
    if (latest.text === undefined) return { ok: false, why: "the approval carries no PR text — the text itself must be approved", approval: latest };
    if (now.text === undefined) return { ok: false, why: "there is no pr.md now — nothing approved to open", approval: latest };
    if (latest.text !== now.text) return { ok: false, why: "stale: the PR text changed after the approval", approval: latest };
  }
  return { ok: true, why: `approved ${latest.at}`, approval: latest };
}
