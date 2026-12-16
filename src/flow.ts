// The logical layout of a set of changes (IDEAS 22, his direction 2026-12-12):
// columns left to right by dependency — what the others use on the left, what
// uses it to the right — with arrows "A uses B" drawn from A back to B.
//
// The relations are what the agent wrote, never a scan: each change's `uses`
// in the pre-commit file and the commit notes, and the analysis tiles' links
// for changes that carry out those tiles.
//
// Pure: no vscode, no node — the tab, the CLI and the tests share it.

/** "This change uses that one": a symbol, `path`, `path#symbol` or `path › symbol`. */
export interface Use { to: string; label?: string }

export interface FlowNode {
  id: string;
  /** The commit it belongs to: a reference resolves inside its own commit first. */
  sha: string;
  path: string;
  symbol?: string;
  uses?: Use[];
  tile?: string;
}

export interface FlowEdge { from: string; to: string; label: string }

export interface Flow {
  /** Node ids per column, left (used by others) to right (uses others). */
  columns: string[][];
  /** Changes with no relation to the others shown. */
  loose: string[];
  edges: FlowEdge[];
  /** `uses` that name no change here: "<from> → <ref>". */
  unresolved: string[];
}

/** `uses: [x, {to: y, label: reads}]` from YAML, tolerant of either form —
 *  and of one bare reference, `uses: m.py#g` (fourth audit, D2). */
export function parseUses(v: unknown): Use[] | undefined {
  if (typeof v === "string" || (v && typeof v === "object" && !Array.isArray(v))) v = [v];
  if (!Array.isArray(v)) return undefined;
  const out: Use[] = [];
  for (const u of v) {
    if (typeof u === "string" && u.trim()) out.push({ to: u.trim() });
    else if (u && typeof u === "object" && typeof (u as { to?: unknown }).to === "string") {
      const o = u as { to: string; label?: unknown };
      out.push({ to: o.to.trim(), ...(typeof o.label === "string" && o.label.trim() ? { label: o.label.trim() } : {}) });
    }
  }
  return out.length ? out : undefined;
}

/** The change a reference names, preferring the same commit, then the latest. */
export function resolveUse(ref: string, from: FlowNode, nodes: FlowNode[]): FlowNode | undefined {
  const r = ref.trim();
  const sep = r.includes("#") ? "#" : r.includes(" › ") ? " › " : undefined;
  const [p, s] = sep ? [r.slice(0, r.indexOf(sep)), r.slice(r.indexOf(sep) + sep.length)] : [undefined, r];
  const last = (x?: string) => x?.split(".").pop();
  const tests: ((n: FlowNode) => boolean)[] = p !== undefined
    ? [(n) => n.path === p && (n.symbol ?? "") === s, (n) => n.path === p && last(n.symbol) === last(s)]
    : [(n) => n.symbol === s, (n) => n.path === s && !n.symbol, (n) => n.path === s, (n) => last(n.symbol) === s,
       (n) => n.path.split("/").pop() === s];
  for (const t of tests) {
    const hits = nodes.filter((n) => n !== from && t(n));
    if (hits.length) return hits.find((n) => n.sha === from.sha) ?? hits[hits.length - 1];
  }
  return undefined;
}

export function flowLayout(nodes: FlowNode[], tileLinks: Map<string, { to: string; label?: string }[]> = new Map()): Flow {
  const edges: FlowEdge[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, label: string) => {
    if (from === to || seen.has(`${from}\u0000${to}`)) return;
    seen.add(`${from}\u0000${to}`);
    edges.push({ from, to, label });
  };
  for (const n of nodes) {
    for (const u of n.uses ?? []) {
      const hit = resolveUse(u.to, n, nodes);
      if (hit) add(n.id, hit.id, u.label ?? "uses");
      else unresolved.push(`${n.path}${n.symbol ? " › " + n.symbol : ""} → ${u.to}`);
    }
  }
  // An analysis link between two tiles relates the changes that carry them out.
  for (const a of nodes) {
    for (const l of a.tile ? tileLinks.get(a.tile) ?? [] : []) {
      for (const b of nodes) if (b.tile === l.to) add(a.id, b.id, l.label ?? "uses");
    }
  }
  const { columns, loose } = layers(nodes.map((n) => n.id), edges);
  return { columns, loose, edges, unresolved };
}

/**
 * Columns for a graph: every edge's `to` stands left of its `from`. Nodes in
 * no edge are `loose`. A cycle stops at the node already on the path; one
 * barycentre pass orders each column against crossings. Shared with the dbt
 * lineage (src/lineage.ts).
 */
export function layers(ids: string[], edges: { from: string; to: string }[]): { columns: string[][]; loose: string[] } {
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const depth = new Map<string, number>();
  const visit = (id: string, path: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0;
    path.add(id);
    const d = Math.max(-1, ...(out.get(id) ?? []).map((t) => visit(t, path))) + 1;
    path.delete(id);
    depth.set(id, d);
    return d;
  };
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  const columns: string[][] = [];
  for (const id of ids) {
    if (!linked.has(id)) continue;
    const d = visit(id, new Set());
    (columns[d] ??= []).push(id);
  }
  const pos = new Map<string, number>();
  columns.forEach((col, i) => {
    if (i > 0) {
      const at = (id: string) => { const t = (out.get(id) ?? []).map((x) => pos.get(x)).filter((x): x is number => x !== undefined); return t.length ? t.reduce((a, b) => a + b, 0) / t.length : Infinity; };
      col.sort((a, b) => at(a) - at(b));
    }
    col.forEach((id, k) => pos.set(id, k));
  });
  return { columns: columns.filter(Boolean), loose: ids.filter((id) => !linked.has(id)) };
}
