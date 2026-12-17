// Everything the lens tab and the extension say to each other. Both sides
// import these types (the tab as type-only), so a renamed field is a compile
// error, not a silent blank in the tab.
//
// `gen` is the number of the lens version a request was made for; the host
// echoes it, and the tab drops replies for another version.

import type { OutlineNode } from "./resolve/symbols";
import type { Input } from "./inputs";
import type { OpenPr } from "./prstate";
import type { Lineage } from "./lineage";
export type { Input } from "./inputs";

/** What the tab draws. Markdown is already HTML; nothing here is code yet. */
export interface ViewTile {
  id: string; title: string; summary: string; details?: string;
  where?: string; status: string; hasCode: boolean;
  change?: { why?: string; diff: string };
  links: { to: string; label?: string; title: string }[];
  tags: string[]; tiles: ViewTile[];
}
export interface ViewGroup { id: string; title: string; summary?: string; open: boolean; groups: ViewGroup[]; tiles: ViewTile[] }
/** A tile placed in the tree: which file (relative to base), which symbol,
 *  and the index of its top-level group (the group's colour). */
export interface Touched { id: string; file: string; symbol?: string; group: number; status: string; title: string }
export interface ViewLens {
  title: string; task?: string; created?: string; agent?: string; lang?: string; repos: string[];
  extract?: string; groups: ViewGroup[]; problems: string[]; file: string; tileCount: number;
  /** Folder the tree starts at, shown as its root. */
  baseName: string;
  touched: Touched[];
  groupTitles: string[];
  /** The task's commits, oldest first, across its repositories. */
  commits: ViewCommit[];
  /** Where the task stands, for the timeline strip. */
  stages: Stages;
  /** His comments to the agent, with their state and the agent's replies. */
  inputs: Input[];
  /** The dbt models the tiles name, as a left-to-right graph; absent with fewer than two related. */
  lineage?: Lineage;
  /** Where he dragged the cards of each diagram (idea 41), by diagram key. */
  layouts?: Record<string, Record<string, { x: number; y: number }>>;
}

export interface Entry { name: string; dir: boolean }

/** An approval's state: none asked for yet, waiting for him, given, or given for
 *  something that has since moved on (a commit after approving). */
export type ApprovalState = "none" | "waiting" | "approved" | "stale" | "rejected";

export interface Stages {
  /** Staged changes with the agent's whys (precommit.yaml), when there are any. */
  /** `drift`: what is staged now differs from what the agent described in
   *  precommit.yaml — he cannot approve what he was not shown. */
  /** `broken`: precommit.yaml is there but does not parse — nothing to approve
   *  until the agent fixes it (it used to vanish from the tab instead). */
  precommit?: { changes: number; missing: number; state: ApprovalState; why: string; drift?: string; broken?: string };
  /** `local`: no repository of the lens has a remote — nothing to push, no approval to ask. */
  push: { state: ApprovalState; why: string; target: string; commits: string[]; local?: boolean };
  /** The PR text the agent drafted (pr.md), when there is one. */
  /** `opened`: the PR is already on the remote (idea 39) — a state of its
   *  own, not an outdated approval. */
  pr?: { state: ApprovalState; why: string; title: string; html: string; base: string; opened?: OpenPr };
}

/** A commit of the task, as the strip of buttons shows it. */
export interface ViewCommit {
  repo: string; sha: string; short: string; subject: string; date: string; time?: string;
  pushed: boolean; noted: boolean; missing: number;
}

/** One change of a commit, per symbol: git's what, the note's why. */
export interface ViewChange {
  id: string; sha: string; short: string; repo: string;
  /** Path from the lens base (the tree's), and from the repository (git's). */
  file: string; path: string;
  symbol?: string; kind: "added" | "changed" | "removed";
  added: number; removed: number;
  lines?: { start: number; end: number };
  why: string; tile?: string; tileTitle?: string;
  /** What this change uses, as the agent wrote it (src/flow.ts). */
  uses?: { to: string; label?: string }[];
}

export interface CommitView {
  sha: string; short: string; repo: string; subject: string; why: string; changes: ViewChange[];
  /** The commit message's body as paragraphs (HTML-escaped), and its trailers. */
  message: string[]; trailers: string[];
}

/** From the tab to the extension. */
export type ToHost =
  | { type: "ready" }
  | { type: "raw" }
  /** `colour`: the tab's colour epoch, echoed — a theme change makes older code replies stale without touching `gen`. */
  | { type: "code"; id: string; gen: number; colour?: number }
  | { type: "open"; id: string }
  | { type: "list"; path: string; gen: number }
  | { type: "outline"; path: string; gen: number }
  /** `symbol`: a change's symbol — found in the file as it is now, before the
   *  lines (which are the commit's, and may have moved). */
  | { type: "openAt"; path: string; line?: number; end?: number; symbol?: string;
      /** A file-level change (no symbol): its commit ("staged" for the
       *  pre-commit) and repository, so the host finds its changed lines. */
      sha?: string; repo?: string; rel?: string }
  | { type: "commit"; repo: string; sha: string; gen: number }
  /** `gen`: the drawing he approved from — the host refuses if anything moved since. */
  | { type: "approve"; kind: "commit" | "push" | "pr"; gen: number }
  /** His "Reject" with a reason, for the commit or the PR (IDEAS 38). */
  | { type: "reject"; kind: "commit" | "pr"; gen: number; reason: string }
  /** `quote`: for a comment on a selection of the PR text, the words selected. */
  | { type: "comment"; phase: "plan" | "precommit" | "pr"; target: string; where: string; text: string; quote?: string }
  /** His reply in a comment's conversation, and his "Resolve" (IDEAS 38). */
  | { type: "reply"; id: string; text: string }
  | { type: "resolve"; id: string }
  /** A diagram's card offsets after a drag or "Spread out"; null = Reset (idea 41). */
  | { type: "layout"; key: string; nodes: Record<string, { x: number; y: number }> | null }
  | { type: "diff"; key: string; repo: string; sha: string; path: string; start?: number; end?: number; gen: number }
  /** His click on "Reload Window" in the newer-build banner. */
  | { type: "reload" };

export interface CodeReply {
  type: "code"; gen: number; id: string; colour?: number;
  html?: string; lines?: string; cut?: number; via?: string; problem?: string;
}

/** From the extension to the tab. */
export type ToTab =
  | { type: "lens"; lens: ViewLens; gen: number }
  | CodeReply
  | { type: "list"; gen: number; path: string; entries: Entry[] }
  | { type: "outline"; gen: number; path: string; nodes: OutlineNode[]; via: string }
  | { type: "commit"; gen: number; data: CommitView }
  | { type: "diff"; gen: number; key: string; html: string }
  | { type: "recolour" }
  /** A newer PatchLens is installed than the one this window runs: the tab shows a banner with "Reload Window". */
  | { type: "skew"; running: string; installed: string }
  | { type: "error"; message: string };
