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

export type Lang = "python" | "kotlin" | "rust" | "sql" | "yaml" | "toml" | "template" | "markdown" | "brace" | "other";

export function langOf(path: string): Lang {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "py" || ext === "pyi") return "python";
  if (ext === "kt" || ext === "kts") return "kotlin";
  if (ext === "rs") return "rust";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "sql") return "sql";
  if (ext === "yml" || ext === "yaml") return "yaml";
  if (ext === "toml" || ext === "ini" || ext === "cfg") return "toml";
  if (["html", "htm", "jinja", "jinja2", "j2", "njk", "twig"].includes(ext)) return "template";
  if (["ts", "tsx", "js", "jsx", "mjs", "java", "scala", "go", "cs", "swift", "c", "cpp", "h"].includes(ext)) return "brace";
  return "other";
}

/** Find `symbol` (dotted for nesting: `Loader.login`) in `text`. */
/** The same text asked about again (every tile in one file, a whole outline)
 *  gets the same lines array, so the per-text masks are computed once. */
let lastText = "";
let lastLines: string[] = [];
function linesOf(text: string): string[] {
  if (text !== lastText) {
    lastText = text;
    lastLines = text.split(/\r?\n/);
  }
  return lastLines;
}

export function findSymbol(text: string, lang: Lang, symbol: string): Block | undefined {
  const lines = linesOf(text);
  const parts = splitSymbol(symbol);
  if (!parts.length) return undefined;
  switch (lang) {
    case "python": return nested(lines, parts, findPython);
    case "markdown": return findMarkdown(lines, symbol);
    case "rust": return findRust(lines, parts);
    case "kotlin":
    case "brace": return nested(lines, parts, findBrace);
    case "yaml": return nested(lines, parts, findYaml);
    case "sql": return findSql(lines, symbol.trim(), { start: 0, end: lines.length - 1 });
    case "toml": return findToml(lines, symbol.trim());
    case "template": return findSql(lines, symbol.trim(), { start: 0, end: lines.length - 1 });
    default: return nested(lines, parts, findBrace) ?? nested(lines, parts, findPython);
  }
}

interface Part { name: string; quoted: boolean }

/** `a.b.c`, but a quoted DSL label like `"orders.v2"` stays one part, and
 *  remembers it was quoted: it names a block label, not a declaration. */
function splitSymbol(s: string): Part[] {
  const out: Part[] = [];
  for (const m of s.trim().matchAll(/"([^"]*)"|'([^']*)'|([^.]+)/g)) {
    const quoted = m[3] === undefined;
    const name = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (name) out.push({ name, quoted });
  }
  return out;
}

interface Hit extends Block { indent: number; decl?: number }

type Finder = (lines: string[], name: string, within: Block, parentIndent: number, quoted?: boolean) => Hit | undefined;

/** Resolve each part of a dotted name inside the block of the part before. */
function nested(lines: string[], parts: Part[], find: Finder): Block | undefined {
  let within: Block = { start: 0, end: lines.length - 1 };
  let indent = -1;
  let found: Block | undefined;
  for (let i = 0; i < parts.length; i++) {
    const hit = find(lines, parts[i].name, within, indent, parts[i].quoted);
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

/** Unicode-aware "the name ends here": `\b` is ASCII-only in JS. */
const ID_END = "(?![\\p{L}\\p{N}_])";

const findPython: Finder = (lines, name, within, parentIndent): Hit | undefined => {
  const n = esc(name);
  const def = new RegExp(`^(\\s*)(?:async\\s+)?(?:def|class)\\s+${n}${ID_END}`, "u");
  // `x = 1`, `x: int = 1`, and a bare annotation `name: str` (pydantic, dataclasses).
  const assign = new RegExp(`^(\\s*)${n}\\s*(?::[^=]*)?(?:=(?!=)|$)`, "u");
  for (const re of [def, assign]) {
    // Every match, then the shallowest: a top-level `def run` beats a method
    // `run` above it, as the language server would have it.
    const hits: { line: number; indent: number }[] = [];
    for (let i = within.start; i <= within.end; i++) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      const indent = indentOf(m[1]);
      if (indent > parentIndent) hits.push({ line: i, indent });
    }
    if (!hits.length) continue;
    const top = Math.min(...hits.map((h) => h.indent));
    const level = hits.filter((h) => h.indent === top);
    // `@overload` stubs come first in the file; the implementation is the one meant.
    const pick = level.find((h) => !decorators(lines, h.line, h.indent, within.start).some((d) => /^\s*@(typing\.)?overload\b/.test(d))) ?? level[0];
    let start = pick.line;
    while (start > within.start && /^\s*@/.test(lines[start - 1]) && indentOf(lines[start - 1]) === pick.indent) start--;
    return { start, end: pythonEnd(lines, pick.line, pick.indent, within.end), indent: pick.indent, decl: pick.line };
  }
  return undefined;
};

function decorators(lines: string[], decl: number, indent: number, floor: number): string[] {
  const out: string[] = [];
  for (let i = decl - 1; i >= floor && /^\s*@/.test(lines[i]) && indentOf(lines[i]) === indent; i--) out.push(lines[i]);
  return out;
}

/** Where a Python scan stands after a line: an open triple quote, and the bracket depth. */
interface PyState { triple: string; depth: number }

const TRIPLE_D = '"""';
const TRIPLE_S = "'''";

/**
 * Carry the state across one line: triple-quoted strings (which span lines and
 * make indentation meaningless), one-line strings, comments, and brackets —
 * together, so `cur.execute("""` … `""")` closes its bracket on the line that
 * closes the string.
 */
function scanPython(line: string, st: PyState): PyState {
  let { triple, depth } = st;
  let q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (triple) {
      if (c === "\\") { i++; continue; }
      if (line.startsWith(triple, i)) { triple = ""; i += 2; }
      continue;
    }
    if (q) {
      if (c === "\\") i++;
      else if (c === q) q = "";
      continue;
    }
    if (c === "#") break;
    if (line.startsWith(TRIPLE_D, i) || line.startsWith(TRIPLE_S, i)) { triple = line.slice(i, i + 3); i += 2; continue; }
    if (c === '"' || c === "'") q = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
  }
  return { triple, depth };
}

/** Last line of the block opened at `decl`: everything indented deeper, plus
 *  the lines of a signature, value or string that spans several lines. */
function pythonEnd(lines: string[], decl: number, indent: number, limit: number): number {
  let end = decl;
  let st = scanPython(lines[decl], { triple: "", depth: 0 });
  for (let i = decl + 1; i <= limit; i++) {
    const line = lines[i];
    if (st.triple || st.depth > 0) { end = i; st = scanPython(line, st); continue; }
    if (blank(line) || /^\s*#/.test(line)) continue;
    if (indentOf(line) <= indent) break;
    end = i;
    st = scanPython(line, st);
  }
  return end;
}

/** Which triple quote is still open after `line`, given the one open before it. */
function tripleAfter(line: string, open: string): string {
  return scanPython(line, { triple: open, depth: 0 }).triple;
}

// ──────────────────────── Kotlin and brace languages ────────────────────────

const findBrace: Finder = (lines, name, within, _indent, quoted): Hit | undefined => {
  const n = esc(name);
  // A quoted name is a block label first: `table("orders") {`, not `val orders`.
  const label = new RegExp(`(?:"${n}"|'${n}')[^{}]*\\{`);
  const quotedLabel = label;
  const tries: RegExp[] = [
    ...(quoted ? [label] : []),
    // A declaration: `class X`, `fun X(`, `fun String.X(`, `val X`, `object X`, `function X(`.
    new RegExp(`\\b(?:class|interface|object|fun|val|var|typealias|function|enum|struct|type|trait|def|func)\\s+(?:<[^>]*>\\s*)?(?:[\\w<>?,. ]+\\.)?${n}\\b`),
    // A method in a class body: `  async login(…) {`, `public void login(…)`.
    new RegExp(`^\\s*(?:(?:public|private|protected|internal|static|async|override|suspend|open|final|abstract)\\s+)*(?:[\\w<>\\[\\],.?]+\\s+)?${n}\\s*\\(`),
    // A DSL block by its quoted label: `table("orders") {` — in the raw line.
    quotedLabel,
    // …or by a bare name: `orders {` — in the masked line, so not inside a string.
    new RegExp(`\\b${n}\\b[^{}]*\\{`),
  ];
  const code = masked(lines, "c");
  for (const re of tries) {
    // Labels live in strings: search them on the raw line; declarations on
    // the masked one, so a declaration inside a string is not one.
    const isLabel = re === label;
    for (let i = within.start; i <= within.end; i++) {
      const line = isLabel ? stripLineComment(lines[i]) : code[i];
      const m = re.exec(line);
      if (!m) continue;
      let start = i;
      while (start > within.start && /^\s*@/.test(lines[start - 1])) start--;
      const end = braceEnd(code, i, m.index + m[0].length - (line[m.index + m[0].length - 1] === "{" ? 1 : 0), within.end);
      return { start, end, indent: indentOf(lines[i]), decl: i };
    }
  }
  return undefined;
};

function stripLineComment(line: string): string {
  const i = line.indexOf("//");
  return i >= 0 && !/["'][^"']*\/\/[^"']*["']/.test(line) ? line.slice(0, i) : line;
}

function nextCode(lines: string[], from: number, limit: number): number | undefined {
  for (let i = from; i <= limit; i++) if (!blank(lines[i])) return i;
  return undefined;
}

// ─────────────────────────────── SQL / Jinja ───────────────────────────────

/** A CTE (`name as (`) or a Jinja block (`{% macro name(` … `{% endmacro %}`). */
function findSql(raw: string[], name: string, within: Block): Block | undefined {
  const lines = masked(raw, "sql");
  const n = esc(name);
  const tag = new RegExp(`\\{%-?\\s*(macro|test|materialization|snapshot|docs|block|call)\\s+${n}\\b`, "i");
  for (let i = within.start; i <= within.end; i++) {
    const m = tag.exec(lines[i]);
    if (!m) continue;
    // Blocks nest (`{% block content %}` around `{% block inner %}`): count them.
    const open = new RegExp(`\\{%-?\\s*${m[1]}\\b`, "gi");
    const close = new RegExp(`\\{%-?\\s*end${m[1]}\\b`, "gi");
    let depth = 0;
    for (let j = i; j <= within.end; j++) {
      const from = j === i ? m.index : 0;
      const tail = lines[j].slice(from);
      const events = [...tail.matchAll(open)].map((x) => ({ at: x.index!, d: 1 }))
        .concat([...tail.matchAll(close)].map((x) => ({ at: x.index!, d: -1 })))
        .sort((a, b) => a.at - b.at);
      for (const e of events) {
        depth += e.d;
        if (depth === 0) return { start: i, end: j };
      }
    }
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

// ─────────────────────────── masking: one scanner per family ───────────────────────────

/** Brace languages (Kotlin, TS, Java…) and SQL/Jinja. Python has its own
 *  scanner (`scanPython`), because indentation needs to know about strings. */
type Family = "c" | "sql";

const maskCache = new WeakMap<string[], Partial<Record<Family, string[]>>>();

/**
 * The lines with comments blanked and strings filled with "_", columns kept,
 * so brackets can be counted on what is left. One scanner per family, so the rules for
 * escapes, multi-line strings and comments are written once:
 * - c:   `//`, slash-star blocks, "…", '…', `…` (may span lines), """…""" (Kotlin);
 *        a `'` not closed on its line is an apostrophe in text (JSX: Don't), not a quote.
 * - sql: `--`, slash-star blocks, `{# #}`, '…' and "…" with `\` escapes.
 */
function masked(lines: string[], family: Family): string[] {
  let cached = maskCache.get(lines);
  if (!cached) maskCache.set(lines, (cached = {}));
  return (cached[family] ??= maskCode(lines, family));
}

function maskCode(lines: string[], family: Family): string[] {
  let block = "";   // closing token of an open comment: "*/" or "#}"
  let multi = "";   // an open multi-line string: '"""' or "`"
  return lines.map((s) => {
    const out = s.split("");
    // Comments become spaces; strings become "_", so a line ending in a string
    // still ends in *something* (`fun t() = "x"` is not `fun t() =`).
    const blank = (from: number, to: number) => { for (let k = from; k < to && k < s.length; k++) out[k] = " "; };
    const fill = (from: number, to: number) => { for (let k = from; k < to && k < s.length; k++) out[k] = "_"; };
    let q = "", qStart = -1;
    for (let j = 0; j < s.length; j++) {
      const c = s[j], c2 = s.slice(j, j + 2), c3 = s.slice(j, j + 3);
      if (block) {
        if (c2 === block) { blank(j, j + 2); j++; block = ""; } else blank(j, j + 1);
        continue;
      }
      if (multi) {
        if (c === "\\" && multi === "`") { fill(j, j + 2); j++; continue; }
        if (s.startsWith(multi, j)) { fill(j, j + multi.length); j += multi.length - 1; multi = ""; } else fill(j, j + 1);
        continue;
      }
      if (q) {
        if (c === "\\") { fill(j, j + 2); j++; continue; }
        fill(j, j + 1);
        if (c === q) q = "";
        continue;
      }
      if (c2 === (family === "c" ? "//" : "--")) { blank(j, s.length); break; }
      if (c2 === "/*" || (family === "sql" && c2 === "{#")) { block = c2 === "/*" ? "*/" : "#}"; blank(j, j + 2); j++; continue; }
      if (family === "c" && c3 === '"""') { multi = '"""'; fill(j, j + 3); j += 2; continue; }
      if (family === "c" && c === "`") { multi = "`"; fill(j, j + 1); continue; }
      // A JS/TS regex literal (/\{…\}/ holds braces): a "/" where a value may
      // start — after ( , = : [ ! & | ? { } ; or at the line's start — not
      // after a name or ")" (that is division).
      if (family === "c" && c === "/" && /[(,=:[!&|?{};]|^$/.test(s.slice(0, j).trimEnd().slice(-1))) {
        const end = regexEnd(s, j);
        if (end > j) { fill(j, end + 1); j = end; continue; }
      }
      if (c === '"' || c === "'") { q = c; qStart = j; fill(j, j + 1); }
    }
    // A brace-language string never spans lines: an unclosed quote was text.
    if (q && family === "c") for (let k = qStart; k < s.length; k++) out[k] = s[k];
    return out.join("");
  });
}

/** The index of the "/" closing a regex literal opened at `start`, or -1. */
function regexEnd(s: string, start: number): number {
  let inClass = false;
  for (let k = start + 1; k < s.length; k++) {
    const c = s[k];
    if (c === "\\") { k++; continue; }
    if (inClass) { if (c === "]") inClass = false; continue; }
    if (c === "[") inClass = true;
    else if (c === "/") return k;
  }
  return -1;
}

/**
 * Where the declaration that starts at (`line`, `col`) ends, on masked lines.
 * A body in braces ends at its matching brace. Without braces — `val x = 1`,
 * `fun f() = g()`, `class A(val b: Int)` — it ends at the first line where the
 * brackets are balanced and the next line does not continue the expression.
 */
function braceEnd(code: string[], line: number, col: number, limit: number): number {
  let paren = 0, brace = 0, inBody = false;
  // In the declaration's head, `<…>` after a name is a generic, and braces in
  // it are a type: `Promise<{ a: number }>` is not the body. Arrows and
  // comparisons (`=>`, `->`, `>=`) do not close it.
  let angle = 0;
  for (let i = line; i <= limit; i++) {
    const s = code[i];
    for (let j = i === line ? col : 0; j < s.length; j++) {
      const c = s[j];
      if (!inBody && c === "<" && /[\w$>\]]/.test(s[j - 1] ?? "")) { angle++; continue; }
      if (!inBody && c === ">" && angle > 0 && s[j - 1] !== "=" && s[j - 1] !== "-") { angle--; continue; }
      if (angle > 0) continue;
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
    if (!inBody && paren <= 0 && brace <= 0) {
      // `fun f() =`, `val x = a +`, `foo(a,` — the expression goes on below.
      if (/(=|->|[+\-*/,]|&&|\|\||\?:)\s*$/.test(s)) continue;
      const next = nextCode(code, i + 1, limit);
      if (next === undefined || !/^\s*(\{|\.|\?\.|:|=|->|\+|-|\*|\/|&&|\|\||\?:|where\b|extends\b|implements\b|throws\b)/.test(code[next])) return i;
    }
  }
  return limit;
}

/** The line where the first `(` at or after (`line`, `col`) closes, on masked lines. */
function parenEnd(code: string[], line: number, col: number, limit: number): number {
  let depth = 0, opened = false;
  for (let i = line; i <= limit; i++) {
    const s = code[i];
    for (let j = i === line ? col : 0; j < s.length; j++) {
      if (s[j] === "(") { depth++; opened = true; }
      else if (s[j] === ")") { depth--; if (opened && depth === 0) return i; }
    }
  }
  return limit;
}

// ─────────────────────────────── Rust ───────────────────────────────
//
// Its own mask and its own rules (his ask, 2026-12-10):
// - `'a` is a lifetime, `'x'` / `'\n'` / `'\u{1F600}'` a char — an apostrophe
//   opens a quote only when a char literal follows;
// - strings may span lines; raw strings r"…", r#"…"#, br##"…"## hold anything;
// - block comments nest;
// - methods live in `impl` blocks, possibly several per type (`impl Foo`,
//   `impl Display for Foo`), so `Foo.render` is searched in all of them;
// - `#[…]` attributes above an item belong to it.

const rustMaskCache = new WeakMap<string[], string[]>();

function maskedRust(lines: string[]): string[] {
  let m = rustMaskCache.get(lines);
  if (!m) rustMaskCache.set(lines, (m = maskRust(lines)));
  return m;
}

function maskRust(lines: string[]): string[] {
  let comment = 0;            // nesting depth of /* */
  let str = "";               // the closing token of an open string: '"' or '"###'
  let raw = false;            // raw strings have no escapes
  const charLit = /^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^'\\])'/u;
  return lines.map((s) => {
    const out = s.split("");
    const blank = (a: number, b: number) => { for (let k = a; k < b && k < s.length; k++) out[k] = " "; };
    const fill = (a: number, b: number) => { for (let k = a; k < b && k < s.length; k++) out[k] = "_"; };
    for (let j = 0; j < s.length; j++) {
      const c = s[j], c2 = s.slice(j, j + 2);
      if (comment) {
        if (c2 === "/*") { comment++; blank(j, j + 2); j++; }
        else if (c2 === "*/") { comment--; blank(j, j + 2); j++; }
        else blank(j, j + 1);
        continue;
      }
      if (str) {
        if (!raw && c === "\\") { fill(j, j + 2); j++; continue; }
        if (s.startsWith(str, j)) { fill(j, j + str.length); j += str.length - 1; str = ""; raw = false; }
        else fill(j, j + 1);
        continue;
      }
      if (c2 === "//") { blank(j, s.length); break; }
      if (c2 === "/*") { comment = 1; blank(j, j + 2); j++; continue; }
      // r"…", r#"…"#, br"…", b"…" — the prefix must not end an identifier (`bar"` is not b"…").
      const rawM = /^(?:b?r)(#*)"/.exec(s.slice(j));
      if (rawM && !/[\w]/.test(s[j - 1] ?? "")) {
        str = '"' + rawM[1];
        raw = true;
        fill(j, j + rawM[0].length);
        j += rawM[0].length - 1;
        continue;
      }
      if (c === '"') { str = '"'; fill(j, j + 1); continue; }
      if (c === "'") {
        const ch = charLit.exec(s.slice(j));
        if (ch) { fill(j, j + ch[0].length); j += ch[0].length - 1; }
        // otherwise a lifetime: `'a` stays as it is
      }
    }
    return out.join("");
  });
}

const RUST_ITEM = "(?:pub(?:\\([^)]*\\))?\\s+)?(?:(?:async|const|unsafe|default|extern(?:\\s+\"[^\"]*\")?)\\s+)*";

/** An item by name: fn, struct, enum, union, trait, mod, const, static, type, macro_rules!. */
const rustDecl = (n: string) =>
  new RegExp(`^\\s*${RUST_ITEM}(fn|struct|enum|union|trait|mod|const|static|type|macro_rules!)\\s+${n}${ID_END}`, "u");

/** An impl block for a type: `impl Foo`, `impl<T> Foo<T>`, `impl Display for Foo`. */
const rustImpl = (n: string) =>
  new RegExp(`^\\s*(?:unsafe\\s+)?impl\\s*(?:<[^{]*?>)?\\s*(?:[^{]*?\\s+for\\s+)?(?:[\\w:]+::)?${n}${ID_END}`, "u");

/** Every block named `name` in `within` (items, and impl blocks for a type), outermost first. */
function rustBlocks(lines: string[], code: string[], name: string, within: Block, items = true): (Block & { decl: number })[] {
  const n = esc(name);
  const res = [rustDecl(n), rustImpl(n)];
  const found: (Block & { decl: number; indent: number })[] = [];
  for (let i = within.start; i <= within.end; i++) {
    const kind = items && res[0].test(code[i]) ? 0 : res[1].test(code[i]) ? 1 : -1;
    if (kind < 0) continue;
    let start = i;
    while (start > within.start && /^\s*#!?\[/.test(code[start - 1])) start--;
    const end = braceEnd(code, i, code[i].search(/\b(fn|struct|enum|union|trait|mod|const|static|type|macro_rules!|impl)\b/), within.end);
    found.push({ start, end, decl: i, indent: indentOf(code[i]) });
  }
  const top = Math.min(...found.map((f) => f.indent));
  // Shallowest first, as the language server would pick.
  return found.sort((a, b) => (a.indent === top ? 0 : 1) - (b.indent === top ? 0 : 1) || a.start - b.start);
}

function findRust(lines: string[], parts: Part[]): Block | undefined {
  const code = maskedRust(lines);
  let scopes: Block[] = [{ start: 0, end: lines.length - 1 }];
  for (let p = 0; p < parts.length; p++) {
    const lastPart = p === parts.length - 1;
    const next: (Block & { decl: number })[] = [];
    for (const sc of scopes) next.push(...rustBlocks(lines, code, parts[p].name, sc));
    if (!next.length) return undefined;
    if (lastPart) {
      // The type itself (struct/enum/trait) over an impl block of it.
      const item = next.find((b) => rustDecl(esc(parts[p].name)).test(code[b.decl]));
      const pick = item ?? next[0];
      return { start: pick.start, end: pick.end };
    }
    scopes = next.map((b) => ({ start: b.decl + 1, end: b.end }));
  }
  return undefined;
}

function outlineRust(lines: string[]): OutlineNode[] {
  const code = maskedRust(lines);
  const item = new RegExp(`^\\s*${RUST_ITEM}(fn|struct|enum|union|trait|mod|const|static|type|macro_rules!)\\s+([\\p{L}_][\\p{L}\\p{N}_]*)`, "u");
  const impl = /^\s*(?:unsafe\s+)?impl\s*(?:<[^{]*?>)?\s*(?:[^{]*?\s+for\s+)?(?:[\w:]+::)?([\p{L}_][\p{L}\p{N}_]*)/u;
  const flat: OutlineNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = item.exec(code[i]);
    const im = !m && impl.exec(code[i]);
    if (!m && !im) continue;
    const kw = m ? m[1] : "impl";
    const name = m ? m[2] : (im as RegExpExecArray)[1];
    let start = i;
    while (start > 0 && /^\s*#!?\[/.test(code[start - 1])) start--;
    const end = braceEnd(code, i, code[i].search(/\b(fn|struct|enum|union|trait|mod|const|static|type|macro_rules!|impl)\b/), lines.length - 1);
    const kind: OutlineNode["kind"] = kw === "fn" ? "function" : kw === "const" || kw === "static" ? "constant"
      : kw === "mod" || kw === "macro_rules!" ? "block" : "class";
    flat.push({ name, kind, start, end, children: [] });
  }
  return nestByRange(flat, (child, parent) => {
    if (child.kind === "function" && parent.kind === "class") child.kind = "method";
  });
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
  const lines = linesOf(text);
  switch (lang) {
    case "python": return outlinePython(lines);
    case "markdown": return outlineMarkdown(lines);
    case "rust": return outlineRust(lines);
    case "kotlin":
    case "brace": return outlineBrace(lines);
    case "sql": return outlineSql(lines);
    case "yaml": return outlineYaml(lines);
    case "toml": return outlineToml(lines);
    case "template": return outlineSql(lines);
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
    const m = /^(\s*)(?:async\s+)?(def|class)\s+([\p{L}_][\p{L}\p{N}_]*)/u.exec(line);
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

/** Not methods, though they look like `name(…) {` at a class body's level. */
const NOT_METHOD = new Set(["if", "for", "while", "switch", "catch", "return", "new", "await", "function", "else", "do", "try", "super", "this"]);

function outlineBrace(lines: string[]): OutlineNode[] {
  // On masked lines: a `function x` inside a string (a test fixture) is not code.
  const code = masked(lines, "c");
  const re = /\b(?:(?:data|enum|sealed|abstract|open|inner|value|annotation)\s+)*(class|interface|object|fun|function)\s+(?:<[^>]*>\s*)?(?:[\w<>?,. ]+\.)?(\w+)/;
  const found: OutlineNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(code[i]);
    if (!m) continue;
    const end = braceEnd(code, i, m.index + m[0].length, lines.length - 1);
    const kind = m[1] === "fun" || m[1] === "function" ? "function" : "class";
    found.push({ name: m[2], kind, start: i, end, children: [] });
    // TS / Java / C# methods carry no keyword: `private async load(dir) {` at
    // the class body's own level.
    if (kind === "class") found.push(...classMethods(code, i, end));
  }
  return nestByRange(found, (child, parent) => {
    if (child.kind === "function" && parent.kind === "class") child.kind = "method";
  });
}

function classMethods(code: string[], start: number, end: number): OutlineNode[] {
  const out: OutlineNode[] = [];
  const head = /^\s*(?:(?:public|private|protected|internal|static|async|override|readonly|abstract|get|set|suspend|open|final)\s+)*(?:[\w<>\[\],.?]+\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/;
  let depth = 0;
  for (let i = start; i <= end; i++) {
    const s = code[i];
    if (depth === 1) {
      const m = head.exec(s);
      // A body must open here or on the next line (`{`), and a keyword
      // declaration (`fun`, `function`) is the main outline's already.
      const opens = m && (/\{\s*$/.test(s) || /^\s*\{/.test(code[i + 1] ?? ""));
      if (m && opens && !NOT_METHOD.has(m[1]) && !/\b(fun|function|class|interface|object)\s/.test(s)) {
        const e = braceEnd(code, i, m.index + m[0].length - 1, end);
        out.push({ name: m[1], kind: "method", start: i, end: e, children: [] });
      }
    }
    for (const c of s) { if (c === "{") depth++; else if (c === "}") depth--; }
  }
  return out;
}

function outlineSql(raw: string[]): OutlineNode[] {
  const lines = masked(raw, "sql");
  const out: OutlineNode[] = [];
  const tag = /\{%-?\s*(macro|test|materialization|snapshot|docs|call|block)\s+(\w+)/i;
  const cte = /(?:^|[\s,(])(\w+)\s+as\s*\(/i;
  for (let i = 0; i < lines.length; i++) {
    const t = tag.exec(lines[i]);
    if (t) {
      const b = findSql(raw, t[2], { start: i, end: lines.length - 1 });
      out.push({ name: t[2], kind: /^block$/i.test(t[1]) ? "block" : "macro", start: i, end: b?.end ?? i, children: [] });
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

// ─────────────────────────────── TOML / INI ───────────────────────────────

const tomlHeader = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/;

/**
 * A table by its dotted name: `repos` is `[repos]` together with its
 * sub-tables (`[[repos.entries]]`), up to the next table that is not under it.
 * `repos.entries` is every `[[repos.entries]]` block. A key (`name = …`) is
 * found inside the table named by the rest of the path, or at the top.
 */
function findToml(lines: string[], symbol: string): Block | undefined {
  const under = (t: string) => t === symbol || t.startsWith(symbol + ".");
  let start = -1, end = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = tomlHeader.exec(lines[i]);
    if (!m) continue;
    if (under(m[1])) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      end = i - 1;
      break;
    }
  }
  if (start >= 0) {
    if (end < 0) end = lines.length - 1;
    // Blank lines and comments just above the next table introduce that table.
    while (end > start && (blank(lines[end]) || /^\s*#/.test(lines[end]))) end--;
    return { start, end };
  }
  // A key: `table.key` or a top-level `key`.
  const dot = symbol.lastIndexOf(".");
  const table = dot > 0 ? symbol.slice(0, dot) : "";
  const key = dot > 0 ? symbol.slice(dot + 1) : symbol;
  const re = new RegExp(`^\\s*["']?${esc(key)}["']?\\s*=`);
  let current = "";
  for (let i = 0; i < lines.length; i++) {
    const h = tomlHeader.exec(lines[i]);
    if (h) { current = h[1]; continue; }
    if (current === table && re.test(lines[i])) {
      let e = i;
      // A multi-line array, inline table or string value.
      if (/[[{]\s*$|"""\s*$|'''\s*$/.test(lines[i])) {
        for (let j = i + 1; j < lines.length; j++) { e = j; if (/^\s*[\]}]|"""|'''/.test(lines[j])) break; }
      }
      return { start: i, end: e };
    }
  }
  return undefined;
}

/** Tables, nested by their dotted names; a repeated `[[x]]` shown once. */
function outlineToml(lines: string[]): OutlineNode[] {
  const top: OutlineNode[] = [];
  const seen = new Map<string, OutlineNode>();
  for (let i = 0; i < lines.length; i++) {
    const m = tomlHeader.exec(lines[i]);
    if (!m || seen.has(m[1])) continue;
    const b = findToml(lines, m[1]);
    const parts = m[1].split(".");
    const node: OutlineNode = { name: parts[parts.length - 1], kind: "block", start: i, end: b?.end ?? i, children: [] };
    seen.set(m[1], node);
    const parent = seen.get(parts.slice(0, -1).join("."));
    (parent ? parent.children : top).push(node);
  }
  return top;
}

// ─────────────────────────────── did you mean ───────────────────────────────

/** Dotted names of everything in an outline: `Loader`, `Loader.login`, … */
export function outlineNames(nodes: OutlineNode[], prefix = ""): string[] {
  return nodes.flatMap((n) => {
    const name = prefix ? `${prefix}.${n.name}` : n.name;
    return [name, ...outlineNames(n.children, name)];
  });
}

/** The closest names to a symbol that did not resolve, best first. */
export function closest(symbol: string, names: string[], max = 3): string[] {
  const want = symbol.toLowerCase();
  const last = want.split(".").pop() ?? want;
  return names
    .map((n) => {
      const low = n.toLowerCase();
      const tail = low.split(".").pop() ?? low;
      return { n, d: Math.min(distance(want, low), distance(last, tail) + 0.5) };
    })
    .filter((x) => x.d <= Math.max(2, Math.floor(last.length / 3)))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((x) => x.n);
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

// ─────────────────────────────── Markdown ───────────────────────────────

interface Heading { line: number; level: number; text: string }

/** Headings outside fenced code blocks. */
function headings(lines: string[]): Heading[] {
  const out: Heading[] = [];
  let fence = "";
  lines.forEach((l, i) => {
    const f = /^\s*(```|~~~)/.exec(l);
    if (f) { fence = fence ? (fence === f[1] ? "" : fence) : f[1]; return; }
    if (fence) return;
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) out.push({ line: i, level: h[1].length, text: h[2] });
  });
  return out;
}

/** A section's last line: before the next heading of the same or a higher level. */
function sectionEnd(lines: string[], hs: Heading[], k: number): number {
  const next = hs.slice(k + 1).find((h) => h.level <= hs[k].level);
  let end = next ? next.line - 1 : lines.length - 1;
  while (end > hs[k].line && blank(lines[end])) end--;
  return end;
}

/**
 * A section by its heading: the whole heading text, or its start — "3." or
 * "3. Architecture" both find "## 3. Architecture and contracts". Case and
 * markup (`**`, backticks) are ignored. Dots are part of a heading, not a path.
 */
function findMarkdown(lines: string[], symbol: string): Block | undefined {
  const norm = (s: string) => s.replace(/[*_`]/g, "").trim().toLowerCase();
  const want = norm(symbol);
  const hs = headings(lines);
  const k = hs.findIndex((h) => norm(h.text) === want) >= 0
    ? hs.findIndex((h) => norm(h.text) === want)
    : hs.findIndex((h) => norm(h.text).startsWith(want));
  return k < 0 ? undefined : { start: hs[k].line, end: sectionEnd(lines, hs, k) };
}

function outlineMarkdown(lines: string[]): OutlineNode[] {
  const hs = headings(lines);
  const flat: OutlineNode[] = hs.map((h, k) => ({ name: h.text.replace(/[*_`]/g, ""), kind: "block", start: h.line, end: sectionEnd(lines, hs, k), children: [] }));
  return nestByRange(flat);
}
