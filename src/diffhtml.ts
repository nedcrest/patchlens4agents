// A commit's diff as rows for the tab. No `vscode` import: the harness uses it too.

import { escapeHtml } from "./highlight";

const CONTEXT = 3;
const MAX_ROWS = 400;

/**
 * A unified diff as +/- rows, cut to one symbol: only rows whose position in
 * the new version falls within lines [start, end] (plus a little context) —
 * git often joins several new functions into one hunk, and a change's tile
 * should show its own lines. All rows when no lines are given.
 */
export function renderUnified(text: string, start?: number, end?: number): string {
  const rows: string[] = [];
  let inHunk = false, oldLine = 0, newLine = 0, lastShown = -1, shown = 0;
  const within = (n: number) => start === undefined || end === undefined || (n >= start - CONTEXT && n <= end + CONTEXT);
  for (const line of text.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) { inHunk = true; oldLine = +h[1]; newLine = +h[2]; continue; }
    if (!inHunk || line.startsWith("\\")) continue;
    const kind = line[0] === "+" ? "add" : line[0] === "-" ? "del" : line[0] === " " ? "same" : "";
    if (!kind) continue;
    // A removed line sits where the new version continues.
    const pos = newLine;
    if (within(pos)) {
      if (lastShown >= 0 && pos > lastShown + 1) rows.push(`<div class="hunk">…</div>`);
      if (++shown > MAX_ROWS) { rows.push(`<div class="hunk">… more in the editor</div>`); break; }
      const num = kind === "del" ? "" : String(newLine);
      const sign = kind === "add" ? "+" : kind === "del" ? "−" : " ";
      rows.push(`<div class="${kind}"><span class="num">${num}</span><span class="sign">${sign}</span>${escapeHtml(line.slice(1)) || " "}</div>`);
      lastShown = pos;
    }
    if (kind !== "add") oldLine++;
    if (kind !== "del") newLine++;
  }
  return rows.length ? `<div class="diff">${rows.join("")}</div>` : `<p class="muted">No lines of this change in the diff.</p>`;
}
