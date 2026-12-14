import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { lineage, lineageTiles, modelOf, readLineage, refsOf, type LineageTile } from "../src/lineage";
import { parseLens } from "../src/lens";

const t = (id: string, model: string, extra: Partial<LineageTile> = {}): LineageTile =>
  ({ id, title: id, group: 0, model, whole: true, links: [], ...extra });

test("refsOf: quotes, package refs, Python models; comments do not count", () => {
  const sql = `
    {# select * from {{ ref('in_jinja_comment') }} #}
    -- {{ ref('in_line_comment') }}
    /* {{ ref("in_block_comment") }} */
    with o as (select * from {{ ref('stg_orders') }}),
         p as (select * from {{ ref("stg_payments") }}),
         x as (select * from {{ ref('other_pkg', 'dim_dates') }}),
         v as (select * from {{ ref('stg_orders', v=2) }})
    select * from {{ source('raw', 'customers') }}`;
  assert.deepEqual(refsOf(sql), ["stg_orders", "stg_payments", "dim_dates"]);
  assert.deepEqual(refsOf(`def model(dbt, s):\n    return dbt.ref("orders")`), ["orders"]);
});

test("modelOf: dbt name, or a .sql/.py path under models/", () => {
  assert.equal(modelOf({ dbt: "orders" }), "orders");
  assert.equal(modelOf({ path: "shop/models/marts/orders.sql" }), "orders");
  assert.equal(modelOf({ path: "models/x.py" }), "x");
  assert.equal(modelOf({ path: "shop/macros/cents.sql" }), undefined);
  assert.equal(modelOf({ path: "dags/pull.py" }), undefined);
});

test("lineage: upstream left, ref only between models on the lens, links add and label", () => {
  const tiles = [t("orders", "orders"), t("stg_o", "stg_orders"), t("stg_p", "stg_payments", { links: [{ to: "orders", label: "amounts" }] }), t("lonely", "dim_x")];
  const text = new Map([
    ["orders", "select * from {{ ref('stg_orders') }} join {{ ref('stg_payments') }} join {{ ref('not_on_lens') }}"],
    ["stg_orders", "select * from {{ source('raw','orders') }}"],
  ]);
  const l = lineage(tiles, text)!;
  assert.deepEqual(l.columns, [["stg_orders", "stg_payments"], ["orders"]]);
  assert.deepEqual(l.loose, ["dim_x"]);
  assert.deepEqual(l.edges.map((e) => `${e.from}>${e.to}:${e.via}:${e.label}`).sort(),
    ["stg_orders>orders:ref:ref", "stg_payments>orders:both:amounts"]);
});

test("lineage: a link with no ref is drawn, a link over a ref keeps the agent's word", () => {
  const l = lineage([
    t("a", "stg_a", { links: [{ to: "b", label: "feeds" }] }),
    t("b", "int_b", { links: [{ to: "c" }] }),
    t("c", "mart_c"),
  ], new Map([["int_b", "{{ ref('stg_a') }}"]]))!;
  assert.deepEqual(l.edges.map((e) => `${e.from}>${e.to}:${e.via}:${e.label}`),
    ["stg_a>int_b:both:feeds", "int_b>mart_c:link:feeds"]);
  assert.deepEqual(l.columns, [["stg_a"], ["int_b"], ["mart_c"]]);
});

test("lineage: one node per model, the whole-model tile stands for it; nothing related → undefined", () => {
  const l = lineage([t("cte", "orders", { whole: false }), t("orders", "orders"), t("stg", "stg_orders")],
    new Map([["orders", "{{ ref('stg_orders') }}"]]))!;
  assert.equal(l.nodes.find((n) => n.model === "orders")?.tile, "orders");
  assert.equal(l.nodes.length, 2);
  assert.equal(lineage([t("a", "a"), t("b", "b")], new Map()), undefined);
});

test("lineage: a cycle still lays out", () => {
  const l = lineage([t("a", "a"), t("b", "b")], new Map([["a", "{{ ref('b') }}"], ["b", "{{ ref('a') }}"]]))!;
  assert.equal(l.columns.flat().sort().join(), "a,b");
});

test("readLineage: models by name and by path; macros and names with no file are not nodes", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "pl-lineage-"));
  try {
    await fs.mkdir(path.join(base, "shop/models/staging"), { recursive: true });
    await fs.mkdir(path.join(base, "shop/models/marts"), { recursive: true });
    await fs.writeFile(path.join(base, "shop/models/staging/stg_orders.sql"), "select 1");
    await fs.writeFile(path.join(base, "shop/models/marts/orders.sql"), "select * from {{ ref('stg_orders') }}");
    await fs.mkdir(path.join(base, "shop/macros"), { recursive: true });
    await fs.writeFile(path.join(base, "shop/macros/money.sql"), "{% macro cents(c) %}{{ c }}{% endmacro %} {{ ref('orders') }}");
    const lens = parseLens(`version: 1
title: t
groups:
  - title: g1
    tiles:
      - { title: Staged orders, dbt: stg_orders, summary: s }
  - title: g2
    tiles:
      - { title: Orders mart, path: shop/models/marts/orders.sql, summary: s }
      - { title: A macro by file name, dbt: money, summary: s }
      - { title: Not a file, dbt: nowhere, summary: s }
`, path.join(base, ".analysis/T-1-x/lens/analysis.yaml"));
    const l = (await readLineage(base, lineageTiles(lens)))!;
    assert.deepEqual(l.columns, [["stg_orders"], ["orders"]]);
    assert.deepEqual(l.nodes.map((n) => [n.model, n.title, n.group]), [["stg_orders", "Staged orders", 0], ["orders", "Orders mart", 1]]);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
