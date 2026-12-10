// Everything the lens tab and the extension say to each other. Both sides
// import these types (the tab as type-only), so a renamed field is a compile
// error, not a silent blank in the tab.
//
// `gen` is the number of the lens version a request was made for; the host
// echoes it, and the tab drops replies for another version.

import type { OutlineNode } from "./resolve/symbols";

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
  title: string; task?: string; created?: string; agent?: string; repos: string[];
  extract?: string; groups: ViewGroup[]; problems: string[]; file: string; tileCount: number;
  /** Folder the tree starts at, shown as its root. */
  baseName: string;
  touched: Touched[];
  groupTitles: string[];
}

export interface Entry { name: string; dir: boolean }

/** From the tab to the extension. */
export type ToHost =
  | { type: "ready" }
  | { type: "raw" }
  | { type: "code"; id: string; gen: number }
  | { type: "open"; id: string }
  | { type: "list"; path: string; gen: number }
  | { type: "outline"; path: string; gen: number }
  | { type: "openAt"; path: string; line?: number; end?: number };

export interface CodeReply {
  type: "code"; gen: number; id: string;
  html?: string; lines?: string; cut?: number; via?: string; problem?: string;
}

/** From the extension to the tab. */
export type ToTab =
  | { type: "lens"; lens: ViewLens; gen: number }
  | CodeReply
  | { type: "list"; gen: number; path: string; entries: Entry[] }
  | { type: "outline"; gen: number; path: string; nodes: OutlineNode[]; via: string }
  | { type: "recolour" }
  | { type: "error"; message: string };
