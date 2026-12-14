import { test } from "node:test";
import assert from "node:assert/strict";
import { findSymbol, langOf, type Block } from "../src/resolve/symbols";

/** Lines of a found block, 1-based like an editor, for readable assertions. */
const at = (b: Block | undefined) => (b ? `${b.start + 1}-${b.end + 1}` : "none");

const PY = `import os

TIMEOUT: int = 30

class Loader:
    """Logs in and downloads."""

    retries = 3

    @property
    def name(self):
        return "x"

    @retry(times=3)
    @log
    async def login(
        self,
        user: str,
    ) -> bool:
        if user:
            return True

        return False

    def download(self):
        pass


def main():
    Loader().login("a")
`;

test("python: class, dotted method with decorators and a multi-line signature", () => {
  assert.equal(at(findSymbol(PY, "python", "Loader")), "5-26");
  assert.equal(at(findSymbol(PY, "python", "Loader.login")), "14-23");
  assert.equal(at(findSymbol(PY, "python", "Loader.name")), "10-12");
  assert.equal(at(findSymbol(PY, "python", "Loader.download")), "25-26");
  assert.equal(at(findSymbol(PY, "python", "main")), "29-30");
});

test("python: a triple-quoted constant whose text starts at column 0", () => {
  const src = 'SCHEMA = """\nCREATE TABLE a (\n  id INT\n);\n"""\n\n\ndef init():\n    pass\n';
  assert.equal(at(findSymbol(src, "python", "SCHEMA")), "1-5");
  assert.equal(at(findSymbol(src, "python", "init")), "8-9");
});

test("python: module and class attributes; a nested name is not found at top level", () => {
  assert.equal(at(findSymbol(PY, "python", "TIMEOUT")), "3-3");
  assert.equal(at(findSymbol(PY, "python", "Loader.retries")), "8-8");
  assert.equal(at(findSymbol(PY, "python", "Loader.nope")), "none");
  assert.equal(at(findSymbol(PY, "python", "Other.login")), "none");
});

const KT = `package x

@Serializable
data class Store(val id: String, val name: String)

class Exporter(private val client: Client) : Base() {
    private val retries = 3

    fun export(rows: List<Row>): Int {
        val s = "a { not a brace"
        // } neither
        return rows.size
    }

    fun String.clean() =
        trim().lowercase()

    companion object {
        const val NAME = "exp"
    }
}

report("weekly_sales") {
    table("orders") {
        column("id")
    }
    table("stores") {
        column("id")
    }
}
`;

test("kotlin: classes with and without a body, methods, extension and expression functions", () => {
  assert.equal(at(findSymbol(KT, "kotlin", "Store")), "3-4");
  assert.equal(at(findSymbol(KT, "kotlin", "Exporter")), "6-21");
  assert.equal(at(findSymbol(KT, "kotlin", "Exporter.export")), "9-13");
  assert.equal(at(findSymbol(KT, "kotlin", "Exporter.retries")), "7-7");
  assert.equal(at(findSymbol(KT, "kotlin", "Exporter.clean")), "15-16");
});

test("kotlin DSL: blocks by their quoted label, dotted", () => {
  assert.equal(at(findSymbol(KT, "kotlin", '"weekly_sales"')), "23-30");
  assert.equal(at(findSymbol(KT, "kotlin", '"weekly_sales"."stores"')), "27-29");
  assert.equal(at(findSymbol(KT, "kotlin", "weekly_sales.orders")), "24-26");
});

const SQL = `{{ config(materialized='incremental') }}

with source as (
    select * from {{ source('raw', 'sales') }}
    where note != ')'  -- a ) in a comment
),

cleaned as (
    select
        id,
        coalesce(qty, 0) as qty
    from source
), final as (select * from cleaned)

select * from final

{% macro cents(col) -%}
    ({{ col }} * 100)::int
{%- endmacro %}
`;

test("sql: CTEs by paren matching (strings and comments ignored), Jinja macros", () => {
  assert.equal(at(findSymbol(SQL, "sql", "source")), "3-6");
  assert.equal(at(findSymbol(SQL, "sql", "cleaned")), "8-13");
  assert.equal(at(findSymbol(SQL, "sql", "final")), "13-13");
  assert.equal(at(findSymbol(SQL, "sql", "cents")), "17-19");
  assert.equal(at(findSymbol(SQL, "sql", "missing")), "none");
});

const YML = `version: 2

models:
  - name: stg_orders
    description: "Orders"
    columns:
      - name: id
        tests:
          - unique
      - name: qty

  - name: stg_stores
    columns:
      - name: id
`;

test("yaml: dbt schema items and keys, dotted", () => {
  assert.equal(at(findSymbol(YML, "yaml", "stg_orders")), "4-10");
  assert.equal(at(findSymbol(YML, "yaml", "stg_orders.columns.id")), "7-9");
  assert.equal(at(findSymbol(YML, "yaml", "stg_stores.columns.id")), "14-14");
  assert.equal(at(findSymbol(YML, "yaml", "models")), "3-14");
});

test("language by extension", () => {
  assert.equal(langOf("a/b.py"), "python");
  assert.equal(langOf("M.kts"), "kotlin");
  assert.equal(langOf("models/x.SQL"), "sql");
  assert.equal(langOf("schema.yml"), "yaml");
  assert.equal(langOf("x.ts"), "brace");
  assert.equal(langOf("README"), "other");
});

import { outline, type OutlineNode } from "../src/resolve/symbols";

const shape = (ns: OutlineNode[]): string[] =>
  ns.flatMap((n) => [`${n.kind} ${n.name} ${n.start + 1}-${n.end + 1}`, ...shape(n.children).map((s) => "  " + s)]);

test("outline python: constants, classes with methods (decorated), functions", () => {
  const src = 'SCHEMA = """\nCREATE TABLE a (id INT);\n"""\n' + PY;
  assert.deepEqual(shape(outline(src, "python")), [
    "constant SCHEMA 1-3",
    "constant TIMEOUT 6-6",
    "class Loader 8-29",
    "  method name 13-15",
    "  method login 17-26",
    "  method download 28-29",
    "function main 32-33",
  ]);
});

test("outline kotlin: classes, methods, top-level functions", () => {
  assert.deepEqual(shape(outline(KT, "kotlin")), [
    "class Store 4-4",
    "class Exporter 6-21",
    "  method export 9-13",
    "  method clean 15-16",
  ]);
});

test("outline sql: CTEs and macros", () => {
  assert.deepEqual(shape(outline(SQL, "sql")), [
    "cte source 3-6", "cte cleaned 8-13", "cte final 13-13", "macro cents 17-19",
  ]);
});

test("outline yaml: top-level keys and dbt '- name:' items only, no service keys", () => {
  assert.deepEqual(shape(outline(YML, "yaml")), [
    "block version 1-1",
    "block models 3-14",
    "  item stg_orders 4-10",
    "    item id 7-9",
    "    item qty 10-10",
    "  item stg_stores 12-14",
    "    item id 14-14",
  ]);
});

import { closest, outlineNames } from "../src/resolve/symbols";

const TOML = `# top
name = "x"

[storage]
data_dir = "data"

[repos]
default_exclude_dirs = [
  ".git",
]

[[repos.entries]]
alias = "a"

[[repos.entries]]
alias = "b"

[chunking]
max = 1
`;

test("toml: a table with its sub-tables, an array of tables, keys", () => {
  assert.equal(at(findSymbol(TOML, "toml", "repos")), "7-16");
  assert.equal(at(findSymbol(TOML, "toml", "repos.entries")), "12-16");
  assert.equal(at(findSymbol(TOML, "toml", "chunking")), "18-19");
  assert.equal(at(findSymbol(TOML, "toml", "repos.default_exclude_dirs")), "8-10");
  assert.equal(at(findSymbol(TOML, "toml", "name")), "2-2");
  assert.equal(at(findSymbol(TOML, "toml", "nope")), "none");
  assert.deepEqual(shape(outline(TOML, "toml")), ["block storage 4-5", "block repos 7-16", "  block entries 12-16", "block chunking 18-19"]);
});

test("did you mean: a typo, a wrong parent, nothing close", () => {
  const names = outlineNames(outline(PY, "python"));
  assert.deepEqual(closest("Loader.logn", names), ["Loader.login"]);
  assert.equal(closest("Reader.login", names)[0], "Loader.login");
  assert.deepEqual(closest("completely_else", names), []);
});

test("templates: Jinja blocks and macros in HTML; toml tables stop before the next table's comment", () => {
  const html = "<html>\n{% block content %}\n  <p>x</p>\n{% endblock %}\n{% macro row(r) %}<tr></tr>{% endmacro %}\n";
  assert.equal(langOf("templates/index.html"), "template");
  assert.equal(at(findSymbol(html, "template", "content")), "2-4");
  assert.equal(at(findSymbol(html, "template", "row")), "5-5");
  assert.deepEqual(shape(outline(html, "template")), ["block content 2-4", "macro row 5-5"]);
  const toml = "[a]\nx = 1\n\n# ─── b ───\n[b]\ny = 2\n";
  assert.equal(at(findSymbol(toml, "toml", "a")), "1-2");
});

test("python audit: strings inside brackets, bare annotations, unicode, shallowest match, @overload", () => {
  const src = [
    "QUERY = dedent(\"\"\"",          // 1
    "select 1",                       // 2
    "\"\"\")",                        // 3
    "",                               // 4
    "class Repo:",                    // 5
    "    name: str",                  // 6
    "    def load(self, cur):",       // 7
    "        cur.execute(\"\"\"",     // 8
    "select *",                       // 9
    "\"\"\")",                        // 10
    "        return cur",             // 11
    "    def run(self):",             // 12
    "        pass",                   // 13
    "",                               // 14
    "def run():",                     // 15
    "    return 1",                   // 16
    "",                               // 17
    "@overload",                      // 18
    "def get(x: int) -> int: ...",    // 19
    "@overload",                      // 20
    "def get(x: str) -> str: ...",    // 21
    "def get(x):",                    // 22
    "    return x",                   // 23
    "",                               // 24
    "def ф():",                       // 25
    "    pass",                       // 26
  ].join("\n");
  assert.equal(at(findSymbol(src, "python", "QUERY")), "1-3");
  assert.equal(at(findSymbol(src, "python", "Repo")), "5-13");
  assert.equal(at(findSymbol(src, "python", "Repo.load")), "7-11");
  assert.equal(at(findSymbol(src, "python", "Repo.name")), "6-6");
  assert.equal(at(findSymbol(src, "python", "run")), "15-16");
  assert.equal(at(findSymbol(src, "python", "Repo.run")), "12-13");
  assert.equal(at(findSymbol(src, "python", "get")), "22-23");
  assert.equal(at(findSymbol(src, "python", "ф")), "25-26");
  assert.deepEqual(shape(outline(src, "python")).filter((l) => !l.startsWith("  ")),
    ["constant QUERY 1-3", "class Repo 5-13", "function run 15-16", "function get 18-19", "function get 20-21", "function get 22-23", "function ф 25-26"]);
});

test("sql/jinja audit: escaped quotes, names in comments, nested blocks", () => {
  const sql = [
    "{# note: renamed as (see below) #}",          // 1
    "with cleaned as (",                            // 2
    "  select regexp_replace(x, '\\'', '') as y",  // 3
    "  from src  -- final as ( not here",           // 4
    "),",                                           // 5
    "/* renamed as (",                              // 6
    "   still a comment ) */",                      // 7
    "renamed as (",                                 // 8
    "  select y from cleaned",                      // 9
    ")",                                            // 10
    "select * from renamed",                        // 11
  ].join("\n");
  assert.equal(at(findSymbol(sql, "sql", "cleaned")), "2-5");
  assert.equal(at(findSymbol(sql, "sql", "renamed")), "8-10");
  assert.equal(at(findSymbol(sql, "sql", "final")), "none");
  assert.deepEqual(shape(outline(sql, "sql")), ["cte cleaned 2-5", "cte renamed 8-10"]);

  const html = "{% block content %}\n<div>\n{% block inner %}\nx\n{% endblock %}\n</div>\n{% endblock %}\n";
  assert.equal(at(findSymbol(html, "template", "content")), "1-7");
  assert.equal(at(findSymbol(html, "template", "inner")), "3-5");
});

test("kotlin: a quoted label is a DSL block, not a declaration of the same name", () => {
  const kt = 'val orders = loadOrders()\nif (orders.isEmpty()) {\n  return\n}\nreport("weekly") {\n  table("orders") {\n    column("id")\n  }\n}\n';
  assert.equal(at(findSymbol(kt, "kotlin", '"orders"')), "6-8");
  assert.equal(at(findSymbol(kt, "kotlin", '"weekly"."orders"')), "6-8");
  assert.equal(at(findSymbol(kt, "kotlin", "orders")), "1-1");
});

test("brace languages: an apostrophe in JSX text, braces inside strings and raw strings", () => {
  const tsx = "function Hello() {\n  return <p>Don't panic</p>;\n}\n\nfunction Bye() {\n  return 1;\n}\n";
  assert.equal(at(findSymbol(tsx, "brace", "Hello")), "1-3");
  assert.equal(at(findSymbol(tsx, "brace", "Bye")), "5-7");
  const kt = 'class A {\n  val q = """\n    { not } a { brace\n  """\n  fun t() = "${x} }"\n}\nfun after() {}\n';
  assert.equal(at(findSymbol(kt, "kotlin", "A")), "1-6");
  assert.equal(at(findSymbol(kt, "kotlin", "A.t")), "5-5");
  assert.equal(at(findSymbol(kt, "kotlin", "after")), "7-7");
});

const RS = `use std::fmt;

/* outer /* nested { */ still comment } */
#[derive(Debug, Clone)]
pub struct Clip<'a> {
    name: &'a str,
}

impl<'a> Clip<'a> {
    pub fn new(name: &'a str) -> Self {
        let brace = '{';
        let raw = r#"not { a "brace" }"#;
        Self { name }
    }

    fn label(&self) -> String {
        format!("{}", self.name)
    }
}

impl fmt::Display for Clip<'_> {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "}}")
    }
}

pub mod audio {
    pub fn duck(level: f32) -> f32 {
        level * 0.5
    }
}

const MAX: usize = 8;

macro_rules! clamp {
    ($x:expr) => { $x.min(1.0) };
}

fn new() {}
`;

test("rust: lifetimes, char and raw strings, nested comments, impl blocks, mods, macros", () => {
  assert.equal(langOf("crates/core/src/clip.rs"), "rust");
  assert.equal(at(findSymbol(RS, "rust", "Clip")), "4-7");
  assert.equal(at(findSymbol(RS, "rust", "Clip.new")), "10-14");
  assert.equal(at(findSymbol(RS, "rust", "Clip.label")), "16-18");
  assert.equal(at(findSymbol(RS, "rust", "Clip.fmt")), "22-24");     // in the Display impl
  assert.equal(at(findSymbol(RS, "rust", "audio.duck")), "28-30");
  assert.equal(at(findSymbol(RS, "rust", "MAX")), "33-33");
  assert.equal(at(findSymbol(RS, "rust", "clamp")), "35-37");
  assert.equal(at(findSymbol(RS, "rust", "new")), "39-39");           // top level, not Clip::new
  assert.deepEqual(shape(outline(RS, "rust")), [
    "class Clip 4-7",
    "class Clip 9-19", "  method new 10-14", "  method label 16-18",
    "class Clip 21-25", "  method fmt 22-24",
    "block audio 27-31", "  function duck 28-30",
    "constant MAX 33-33",
    "block clamp 35-37",
    "function new 39-39",
  ]);
});

test("brace languages: braces in a generic return type are not the body", () => {
  const ts = "async function load(dir: string): Promise<{ lens: Lens; base: string } | undefined> {\n  const x = a < b;\n  return f(() => 1);\n}\nfunction next() {}\n";
  assert.equal(at(findSymbol(ts, "brace", "load")), "1-4");
  assert.equal(at(findSymbol(ts, "brace", "next")), "5-5");
  const kt = "fun <T> pick(xs: List<T>): Map<String, T> {\n  return xs.associateBy { it.toString() }\n}\n";
  assert.equal(at(findSymbol(kt, "kotlin", "pick")), "1-3");
});

test("brace outline: TS class methods without a keyword; declarations inside strings are not code", () => {
  const ts = [
    "export class LensPanel {",                       // 1
    "  private gen = 0;",                             // 2
    "  static show(ctx: Ctx): LensPanel {",           // 3
    "    if (x) { return y; }",                       // 4
    "    return new LensPanel(ctx);",                 // 5
    "  }",                                            // 6
    "  private async commits(lens: Lens): Promise<{ a: number }[]> {", // 7
    "    for (const c of lens.commits) {}",           // 8
    "    return [];",                                 // 9
    "  }",                                            // 10
    "}",                                              // 11
    'const fixture = "async function load(dir) {";',  // 12
  ].join("\n");
  assert.deepEqual(shape(outline(ts, "brace")), ["class LensPanel 1-11", "  method show 3-6", "  method commits 7-10"]);
  assert.equal(at(findSymbol(ts, "brace", "LensPanel.commits")), "7-10");
  assert.equal(at(findSymbol(ts, "brace", "load")), "none");
});

test("brace mask: JS/TS regex literals with braces are not code; division is not a regex", () => {
  const ts = "function a(s: string) {\n  if (/^\\s*(\\{|\\.)/.test(s)) return 1;\n  const r = x / 2 / y;\n  return s.replace(/[{}]/g, \"\");\n}\nfunction b() {}\n";
  assert.equal(at(findSymbol(ts, "brace", "a")), "1-5");
  assert.equal(at(findSymbol(ts, "brace", "b")), "6-6");
});

test("markdown: a section by its heading or its start, code fences ignored", () => {
  const md = "# Plan\n\n## 1. Goal\nx\n\n## 3. Architecture and contracts\n### 3.1 Seeds\ny\n```\n## not a heading\n```\n### 3.2 Tracks\nz\n\n## 4. Steps\nw\n";
  assert.equal(langOf("docs/SUBJECTS.md"), "markdown");
  assert.equal(at(findSymbol(md, "markdown", "3.")), "6-13");
  assert.equal(at(findSymbol(md, "markdown", "3. Architecture and contracts")), "6-13");
  assert.equal(at(findSymbol(md, "markdown", "3.1 seeds")), "7-11");
  assert.equal(at(findSymbol(md, "markdown", "not a heading")), "none");
  assert.deepEqual(shape(outline(md, "markdown")).slice(0, 4), ["block Plan 1-16", "  block 1. Goal 3-4", "  block 3. Architecture and contracts 6-13", "    block 3.1 Seeds 7-11"]);
});

test("third audit R1/R3: a call is not a declaration; const bindings and $ names are; the shallowest wins", () => {
  const ts = [
    "function main() { return compute(2); }",           // 1
    "const compute = (x: number) => {",                  // 2
    "  return x * 2;",                                   // 3
    "};",                                                // 4
    "class Auth {",                                      // 5
    "  async go() { await login(\"a\"); }",              // 6
    "  async login(u: string): Promise<void> {",         // 7
    "    return;",                                       // 8
    "  }",                                               // 9
    "}",                                                 // 10
    "const $fetch = () => {",                            // 11
    "};",                                                // 12
  ].join("\n");
  assert.equal(at(findSymbol(ts, "brace", "compute")), "2-4");
  assert.equal(at(findSymbol(ts, "brace", "Auth.login")), "7-9");
  assert.equal(at(findSymbol(ts, "brace", "$fetch")), "11-12");
  const kt = ["class Session {", "  fun login() {", "  }", "}", "fun login() {", "  call()", "}"].join("\n");
  assert.equal(at(findSymbol(kt, "kotlin", "login")), "5-7");
  assert.equal(at(findSymbol(kt, "kotlin", "Session.login")), "2-3");
});

test("third audit R4: a Kotlin DSL label inside a block comment is not the block", () => {
  const kt = ["/* table(\"orders\") { */", "report(\"weekly\") {", "  table(\"orders\") {", "    col(\"id\")", "  }", "}"].join("\n");
  assert.equal(at(findSymbol(kt, "kotlin", '"orders"')), "3-5");
});

test("third audit R2/3.3: Python — not in docstrings, not keyword arguments, not method locals; multi-line decorators kept", () => {
  const py = [
    '"""Example:',                     // 1
    "",                                // 2
    "def handler(event):",             // 3
    "    return 1",                    // 4
    '"""',                             // 5
    "client = Client(",                // 6
    "    timeout=30,",                 // 7
    ")",                               // 8
    "class A:",                        // 9
    "    def f(self):",                // 10
    "        result = 1",              // 11
    "@app.route(",                     // 12
    '    "/x",',                       // 13
    ")",                               // 14
    "def handler(event):",             // 15
    "    return 2",                    // 16
  ].join("\n");
  assert.equal(at(findSymbol(py, "python", "handler")), "12-16");
  assert.equal(at(findSymbol(py, "python", "timeout")), "none");
  assert.equal(at(findSymbol(py, "python", "A.result")), "none");
  assert.equal(at(findSymbol(py, "python", "client")), "6-8");
});

test("third audit R5/C3: YAML — block-scalar text is not a key; outline ends from indentation", () => {
  const y = [
    "models:",                   // 1
    "  - name: a",               // 2
    "    description: |",        // 3
    "      tests: run nightly",  // 4
    "      - name: b",           // 5
    "  - name: c",               // 6
    "tests:",                    // 7
    "  - x",                     // 8
  ].join("\n");
  assert.equal(at(findSymbol(y, "yaml", "tests")), "7-8");
  assert.equal(at(findSymbol(y, "yaml", "models.b")), "none");
  assert.equal(at(findSymbol(y, "yaml", "models.c")), "6-6");
  assert.deepEqual(shape(outline(y, "yaml")), ["block models 1-6", "  item a 2-5", "  item c 6-6", "block tests 7-8"]);
  const big = Array.from({ length: 40000 }, (_, i) => `k${i}:\n  v: ${i}`).join("\n");
  const t0 = Date.now();
  outline(big, "yaml");
  assert.ok(Date.now() - t0 < 2000, `outline of 80k lines took ${Date.now() - t0} ms`);
});

test("third audit R6: TOML — array-of-arrays and triple-quoted text are not table headers", () => {
  const t = ["[matrix]", "include = [", '  ["a", "b"],', '  ["c", "d"],', "]", "os = \"linux\"", 'doc = """', "[not.a.table]", '"""', "", "[next]", "x = 1"].join("\n");
  assert.equal(at(findSymbol(t, "toml", "matrix")), "1-9");
  assert.equal(at(findSymbol(t, "toml", "matrix.os")), "6-6");
  assert.equal(at(findSymbol(t, "toml", "not.a.table")), "none");
});

test("brace mask: a regex literal after return/typeof/… is a regex, so its braces are not code", () => {
  const ts = "function a(r: string) {\n  return /^\\s*(?:\\{|=>)[^;{=]*/.test(r);\n}\nfunction b() {}\n";
  assert.equal(at(findSymbol(ts, "brace", "a")), "1-3");
  assert.equal(at(findSymbol(ts, "brace", "b")), "4-4");
  const div = "function c(x: number) {\n  const returned = 4;\n  return returned / 2 / x;\n}\n";
  assert.equal(at(findSymbol(div, "brace", "c")), "1-4");
});
