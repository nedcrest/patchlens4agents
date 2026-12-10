// Find where a named symbol lives in a file's text, without a language server.
//
// The language server is asked first (resolve/locate.ts); this is what answers
// when there is none — SQL and Jinja have none, Kotlin often has none, and
// Python's may not be ready yet. Each language gets the cheapest parsing that
// finds the block a person would point at: indentation for Python and YAML,
// brace matching for Kotlin, paren matching for SQL CTEs, tags for Jinja.
//
// Line numbers here are 0-based and inclusive. No `vscode` import: unit-tested
// under plain Node.

export interface Block { start: number; end: number }

export type Lang = "python" | "kotlin" | "sql" | "yaml" | "brace" | "other";

export function langOf(path: string): Lang {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "py" || ext === "pyi") return "python";
  if (ext === "kt" || ext === "kts") return "kotlin";
  if (ext === "sql") return "sql";
  if (ext === "yml" || ext === "yaml") return "yaml";
  if (["ts", "tsx", "js", "jsx", "mjs", "java", "scala", "go", "cs", "rs", "swift", "c", "cpp", "h"].includes(ext)) return "brace";
  return "other";
}

/** Find `symbol` (dotted for nesting: `Loader.login`) in `text`. */
export function findSymbol(text: string, lang: Lang, symbol: string): Block | undefined {
  const lines = text.split(/\r?\n/);
  const parts = splitSymbol(symbol);
  if (!parts.length) return undefined;
  switch (lang) {
    case "python": return nested(lines, parts, findPython);
    case "kotlin":
    case "brace": return nested(lines, parts, findBrace);
    case "yaml": return nested(lines, parts, findYaml);
    case "sql": return findSql(lines, symbol.trim(), { start: 0, end: lines.length - 1 });
    default: return nested(lines, parts, findBrace) ?? nested(lines, parts, findPython);
  }
}

/** `a.b.c`, but a quoted DSL label like `"orders.v2"` stays one part. */
function splitSymbol(s: string): string[] {
  const out: string[] = [];
  for (const m of s.trim().matchAll(/"([^"]*)"|'([^']*)'|([^.]+)/g)) {
    const part = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (part) out.push(part);
  }
  return out;
}

interface Hit extends Block { indent: number; decl?: number }

type Finder = (lines: string[], name: string, within: Block, parentIndent: number) => Hit | undefined;

/** Resolve each part of a dotted name inside the block of the part before. */
function nested(lines: string[], parts: string[], find: Finder): Block | undefined {
  let within: Block = { start: 0, end: lines.length - 1 };
  let indent = -1;
  let found: Block | undefined;
  for (let i = 0; i < parts.length; i++) {
    const hit = find(lines, parts[i], within, indent);
    if (!hit) return undefined;
    found = { start: hit.start, end: hit.end };
    // The next part is searched below the declaration line of this one.
    within = { start: hit.decl ?? hit.start, end: hit.end };
    if (i < parts.length - 1) within = { start: within.start + 1, end: within.end };
    indent = hit.indent;
  }
  return found;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n++;
    else if (ch === "\t") n += 4;
    else break;
  }
  return n;
}

const blank = (line: string) => /^\s*$/.test(line);

// ─────────────────────────────── Python ───────────────────────────────

const findPython: Finder = (lines, name, within, parentIndent): Hit | undefined => {
  const def = new RegExp(`^(\\s*)(?:async\\s+)?(?:def|class)\\s+${esc(name)}\\b`);
  const assign = new RegExp(`^(\\s*)${esc(name)}\\s*(?::[^=]+)?=(?!=)`);
  for (const re of [def, assign]) {
    for (let i = within.start; i <= within.end; i++) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      const indent = indentOf(m[1]);
      if (indent <= parentIndent) continue;
      let start = i;
      while (start > within.start && /^\s*@/.test(lines[start - 1]) && indentOf(lines[start - 1]) === indent) start--;
      return { start, end: pythonEnd(lines, i, indent, within.end), indent, decl: i };
    }
  }
  return undefined;
};

/** Last line of the block opened at `decl`: everything indented deeper,
 *  plus the lines of a signature or value that spans several lines. */
function pythonEnd(lines: string[], decl: number, indent: number, limit: number): number {
  let end = decl;
  let depth = bracketDelta(lines[decl]);
  // Inside a triple-quoted string, indentation means nothing: SQL in a
  // `SCHEMA = """` constant starts at column 0 and still belongs to it.
  let triple = tripleAfter(lines[decl], "");
  for (let i = decl + 1; i <= limit; i++) {
    const line = lines[i];
    if (triple) { end = i; triple = tripleAfter(line, triple); continue; }
    if (depth > 0) { end = i; depth += bracketDelta(line); triple = tripleAfter(line, ""); continue; }
    if (blank(line) || /^\s*#/.test(line)) continue;
    if (indentOf(line) <= indent) break;
    end = i;
    depth += bracketDelta(line);
    triple = tripleAfter(line, "");
  }
  return end;
}

/** Which triple quote is still open after `line`, given the one open before it. */
function tripleAfter(line: string, open: string): string {
  let state = open;
  for (const m of line.matchAll(/"""|'''/g)) {
    if (!state) state = m[0];
    else if (state === m[0]) state = "";
  }
  return state;
}

/** Open minus closed brackets on a line, ignoring strings and comments (roughly). */
function bracketDelta(line: string): number {
  let d = 0, q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === "#") break;
    if (c === '"' || c === "'") q = c;
    else if ("([{".includes(c)) d++;
    else if (")]}".includes(c)) d--;
  }
  return d;
}

// ──────────────────────── Kotlin and brace languages ────────────────────────

const findBrace: Finder = (lines, name, within): Hit | undefined => {
  const n = esc(name);
  const tries: RegExp[] = [
    // A declaration: `class X`, `fun X(`, `fun String.X(`, `val X`, `object X`, `function X(`.
    new RegExp(`\\b(?:class|interface|object|fun|val|var|typealias|function|enum|struct|type|trait|def|func)\\s+(?:<[^>]*>\\s*)?(?:[\\w<>?,. ]+\\.)?${n}\\b`),
    // A method in a class body: `  async login(…) {`, `public void login(…)`.
    new RegExp(`^\\s*(?:(?:public|private|protected|internal|static|async|override|suspend|open|final|abstract)\\s+)*(?:[\\w<>\\[\\],.?]+\\s+)?${n}\\s*\\(`),
    // A DSL block by its label: `table("orders") {`, `orders {`.
    new RegExp(`(?:"${n}"|'${n}'|\\b${n}\\b)[^{}]*\\{`),
  ];
  for (const re of tries) {
    for (let i = within.start; i <= within.end; i++) {
      const line = stripLineComment(lines[i]);
      const m = re.exec(line);
      if (!m) continue;
      let start = i;
      while (start > within.start && /^\s*@/.test(lines[start - 1])) start--;
      const end = braceEnd(lines, i, m.index + m[0].length - (line[m.index + m[0].length - 1] === "{" ? 1 : 0), within.end);
      return { start, end, indent: indentOf(lines[i]), decl: i };
    }
  }
  return undefined;
};

function stripLineComment(line: string): string {
  const i = line.indexOf("//");
  return i >= 0 && !/["'][^"']*\/\/[^"']*["']/.test(line) ? line.slice(0, i) : line;
}

/**
 * Where the declaration that starts at (`line`, `col`) ends.
 * A body in braces ends at its matching brace. Without braces — `val x = 1`,
 * `fun f() = g()`, `class A(val b: Int)` — it ends at the first line where the
 * brackets are balanced and the next line does not continue the expression.
 */
function braceEnd(lines: string[], line: number, col: number, limit: number): number {
  let paren = 0, brace = 0, inBody = false;
  let q = "", block = false;
  for (let i = line; i <= limit; i++) {
    const s = lines[i];
    for (let j = i === line ? col : 0; j < s.length; j++) {
      const c = s[j], c2 = s.slice(j, j + 2), c3 = s.slice(j, j + 3);
      if (block) { if (c2 === "*/") { block = false; j++; } continue; }
      if (q) {
        if (q === '"""') { if (c3 === '"""') { q = ""; j += 2; } continue; }
        if (c === "\\") { j++; continue; }
        if (c === q) q = "";
        continue;
      }
      if (c2 === "//") break;
      if (c2 === "/*") { block = true; j++; continue; }
      if (c3 === '"""') { q = '"""'; j += 2; continue; }
      if (c === '"' || c === "'" || c === "`") { q = c; continue; }
      if (c === "(" || c === "[") paren++;
      else if (c === ")" || c === "]") paren--;
      else if (c === "{") {
        if (paren === 0 && !inBody) inBody = true;
        brace++;
      } else if (c === "}") {
        brace--;
        if (inBody && brace === 0) return i;
      }
    }
    if (!inBody && paren <= 0 && brace <= 0 && !q && !block) {
      // `fun f() =`, `val x = a +`, `foo(a,` — the expression goes on below.
      if (/(=|->|[+\-*/,]|&&|\|\||\?:)\s*$/.test(stripLineComment(s))) continue;
      const next = nextCode(lines, i + 1, limit);
      if (next === undefined || !/^\s*(\{|\.|\?\.|:|=|->|\+|-|\*|\/|&&|\|\||\?:|where\b|extends\b|implements\b|throws\b)/.test(lines[next])) return i;
    }
  }
  return limit;
}

function nextCode(lines: string[], from: number, limit: number): number | undefined {
  for (let i = from; i <= limit; i++) if (!blank(lines[i])) return i;
  return undefined;
}

// ─────────────────────────────── SQL / Jinja ───────────────────────────────

/** A CTE (`name as (`) or a Jinja block (`{% macro name(` … `{% endmacro %}`). */
function findSql(lines: string[], name: string, within: Block): Block | undefined {
  const n = esc(name);
  const tag = new RegExp(`\\{%-?\\s*(macro|test|materialization|snapshot|docs)\\s+${n}\\b`, "i");
  for (let i = within.start; i <= within.end; i++) {
    const m = tag.exec(lines[i]);
    if (!m) continue;
    const close = new RegExp(`\\{%-?\\s*end${m[1]}\\b`, "i");
    for (let j = i; j <= within.end; j++) if (close.test(lines[j])) return { start: i, end: j };
    return { start: i, end: within.end };
  }
  const cte = new RegExp(`(?:^|[\\s,(])${n}\\s+as\\s*(?:\\(|$)`, "i");
  for (let i = within.start; i <= within.end; i++) {
    const m = cte.exec(lines[i]);
    if (!m) continue;
    return { start: i, end: parenEnd(lines, i, m.index, within.end) };
  }
  return undefined;
}

/** The line where the first `(` at or after (`line`, `col`) closes. */
function parenEnd(lines: string[], line: number, col: number, limit: number): number {
  let depth = 0, opened = false, q = "", block = false;
  for (let i = line; i <= limit; i++) {
    const s = lines[i];
    for (let j = i === line ? col : 0; j < s.length; j++) {
      const c = s[j], c2 = s.slice(j, j + 2);
      if (block) { if (c2 === "*/") { block = false; j++; } continue; }
      if (q) { if (c === q) q = ""; continue; }
      if (c2 === "--") break;
      if (c2 === "/*") { block = true; j++; continue; }
      if (c === "'" || c === '"') { q = c; continue; }
      if (c === "(") { depth++; opened = true; }
      else if (c === ")") { depth--; if (opened && depth === 0) return i; }
    }
  }
  return limit;
}

// ─────────────────────────────── YAML ───────────────────────────────

/** `- name: X` list item (dbt schema files) or a `X:` key, as a block. */
const findYaml: Finder = (lines, name, within, parentIndent): Hit | undefined => {
  const n = esc(name);
  const item = new RegExp(`^(\\s*)-\\s+name:\\s*["']?${n}["']?\\s*(?:#.*)?$`);
  const key = new RegExp(`^(\\s*)["']?${n}["']?\\s*:`);
  for (const re of [item, key]) {
    for (let i = within.start; i <= within.end; i++) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      const indent = indentOf(m[1]);
      if (indent <= parentIndent) continue;
      let end = i;
      for (let j = i + 1; j <= within.end; j++) {
        if (blank(lines[j]) || /^\s*#/.test(lines[j])) continue;
        if (indentOf(lines[j]) <= indent) break;
        end = j;
      }
      return { start: i, end, indent, decl: i };
    }
  }
  return undefined;
};

// ─────────────────────────────── outline ───────────────────────────────

/** One entry of a file's outline: what a tree shows under the file. */
export interface OutlineNode {
  name: string;
  kind: "class" | "function" | "method" | "constant" | "cte" | "macro" | "item" | "block";
  start: number;
  end: number;
  children: OutlineNode[];
}

/**
 * The structure of a file, for the tree view, when no language server gives
 * one. Deliberately shallow: what a person scans for — classes and their
 * methods, functions, module constants, CTEs, macros, dbt schema items.
 */
export function outline(text: string, lang: Lang): OutlineNode[] {
  const lines = text.split(/\r?\n/);
  switch (lang) {
    case "python": return outlinePython(lines);
    case "kotlin":
    case "brace": return outlineBrace(lines);
    case "sql": return outlineSql(lines);
    case "yaml": return outlineYaml(lines);
    default: return [];
  }
}

function outlinePython(lines: string[]): OutlineNode[] {
  const top: OutlineNode[] = [];
  const stack: { indent: number; node: OutlineNode }[] = [];
  let triple = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (triple) { triple = tripleAfter(line, triple); continue; }
    const m = /^(\s*)(?:async\s+)?(def|class)\s+(\w+)/.exec(line);
    const c = !m && /^([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=(?!=)/.exec(line);
    triple = tripleAfter(line, "");
    if (!m && !c) continue;
    const indent = m ? indentOf(m[1]) : 0;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    const end = pythonEnd(lines, i, indent, lines.length - 1);
    const node: OutlineNode = m
      ? { name: m[3], kind: m[2] === "class" ? "class" : parent?.kind === "class" ? "method" : "function", start: i, end, children: [] }
      : { name: (c as RegExpExecArray)[1], kind: "constant", start: i, end, children: [] };
    if (m && node.kind !== "constant") {
      let s = i;
      while (s > 0 && /^\s*@/.test(lines[s - 1]) && indentOf(lines[s - 1]) === indent) s--;
      node.start = s;
    }
    (parent ? parent.children : top).push(node);
    if (m) stack.push({ indent, node });
    if (c) triple = "";   // the constant's own block already skipped its string
    if (c) i = end;
  }
  return top;
}

function outlineBrace(lines: string[]): OutlineNode[] {
  const re = /\b(?:(?:data|enum|sealed|abstract|open|inner|value|annotation)\s+)*(class|interface|object|fun|function)\s+(?:<[^>]*>\s*)?(?:[\w<>?,. ]+\.)?(\w+)/;
  const found: OutlineNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = stripLineComment(lines[i]);
    const m = re.exec(line);
    if (!m || /^\s*(\*|\/\/)/.test(lines[i])) continue;
    const end = braceEnd(lines, i, m.index + m[0].length, lines.length - 1);
    const kind = m[1] === "fun" || m[1] === "function" ? "function" : "class";
    found.push({ name: m[2], kind, start: i, end, children: [] });
  }
  return nestByRange(found, (child, parent) => {
    if (child.kind === "function" && parent.kind === "class") child.kind = "method";
  });
}

function outlineSql(lines: string[]): OutlineNode[] {
  const out: OutlineNode[] = [];
  const tag = /\{%-?\s*(macro|test|materialization|snapshot)\s+(\w+)/i;
  const cte = /(?:^|[\s,(])(\w+)\s+as\s*\(/i;
  for (let i = 0; i < lines.length; i++) {
    const t = tag.exec(lines[i]);
    if (t) {
      const b = findSql(lines, t[2], { start: i, end: lines.length - 1 });
      out.push({ name: t[2], kind: "macro", start: i, end: b?.end ?? i, children: [] });
      continue;
    }
    const c = cte.exec(lines[i]);
    if (c && !/^(select|from|cast|over|exists|in|not|then|else|when|end)$/i.test(c[1])) {
      out.push({ name: c[1], kind: "cte", start: i, end: parenEnd(lines, i, c.index, lines.length - 1), children: [] });
    }
  }
  return nestByRange(out, undefined, true);
}

function outlineYaml(lines: string[]): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const item = /^(\s*)-\s+name:\s*["']?([\w.-]+)["']?/.exec(lines[i]);
    const key = !item && /^([\w.-]+)\s*:/.exec(lines[i]);
    if (!item && !key) continue;
    const name = item ? item[2] : (key as RegExpExecArray)[1];
    const hit = findYaml(lines, name, { start: i, end: lines.length - 1 }, -1);
    out.push({ name, kind: item ? "item" : "block", start: i, end: hit?.end ?? i, children: [] });
  }
  return nestByRange(out);
}

/** Nest flat entries by line containment: an entry inside another's lines is its child. */
function nestByRange(
  flat: OutlineNode[],
  onNest?: (child: OutlineNode, parent: OutlineNode) => void,
  closerOpensSibling = false,
): OutlineNode[] {
  const top: OutlineNode[] = [];
  const stack: OutlineNode[] = [];
  for (const n of [...flat].sort((a, b) => a.start - b.start || b.end - a.end)) {
    // In SQL, `), final as (` opens a sibling on the line where the previous
    // CTE closes, so there a child must start before its parent's last line.
    // Elsewhere (a YAML item on its model's last line) the last line counts.
    const inside = (p: OutlineNode) =>
      n.start > p.start && n.end <= p.end && (!closerOpensSibling || n.start < p.end || n.end < p.end);
    while (stack.length && !inside(stack[stack.length - 1])) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) { onNest?.(n, parent); parent.children.push(n); } else top.push(n);
    stack.push(n);
  }
  return top;
}
