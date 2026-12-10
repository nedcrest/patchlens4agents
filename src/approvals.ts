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
  /** For "commit": each repository's staged tree (git write-tree) — what he saw staged. */
  index?: Record<string, string>;
}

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

export interface Verdict { ok: boolean; why: string; approval?: Approval }

/**
 * Whether the latest approval of a kind still holds for these HEADs: every
 * repository he approved is still at the HEAD he saw, and no repository of
 * the task has moved on without him.
 */
export function judge(
  approvals: Approval[], kind: ApprovalKind, heads: Record<string, string>,
  now: { index?: Record<string, string>; text?: string } = {},
): Verdict {
  const latest = approvals.filter((a) => a.kind === kind).pop();
  if (!latest) return { ok: false, why: `not approved: he has not pressed "Approve ${kind}" in the lens yet` };
  for (const [repo, head] of Object.entries(heads)) {
    const seen = latest.heads[repo];
    const name = repo || "the repository";
    if (!seen) return { ok: false, why: `stale: ${name} was not part of what he approved`, approval: latest };
    if (!head.startsWith(seen) && !seen.startsWith(head)) {
      return { ok: false, why: `stale: ${name} moved on after he approved (approved ${seen.slice(0, 7)}, now ${head.slice(0, 7)})`, approval: latest };
    }
  }
  // A commit approval is for exactly what was staged; a PR approval for
  // exactly the text he read.
  if (kind === "commit" && now.index) {
    for (const [repo, tree] of Object.entries(now.index)) {
      if (latest.index?.[repo] !== tree) return { ok: false, why: `stale: what is staged in ${repo || "the repository"} changed after he approved`, approval: latest };
    }
  }
  if (kind === "pr" && now.text !== undefined && latest.text !== undefined && latest.text !== now.text) {
    return { ok: false, why: "stale: the PR text changed after he approved", approval: latest };
  }
  return { ok: true, why: `approved ${latest.at}`, approval: latest };
}
