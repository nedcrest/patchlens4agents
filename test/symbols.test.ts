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
