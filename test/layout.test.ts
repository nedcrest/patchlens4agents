import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { cleanLayouts, readLayouts, writeLayout } from "../src/layout";

test("diagram layouts: kept per diagram beside the lens; null resets one (idea 41)", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-layout-"));
  assert.deepEqual(await readLayouts(dir), {});
  await writeLayout(dir, "flow:abc", { "chg:abc:a.py#f": { x: 10.4, y: -220 } });
  await writeLayout(dir, "lineage", { stg_orders: { x: 0, y: 40 } });
  assert.deepEqual(await readLayouts(dir), { "flow:abc": { "chg:abc:a.py#f": { x: 10, y: -220 } }, lineage: { stg_orders: { x: 0, y: 40 } } });
  await writeLayout(dir, "flow:abc", null);
  assert.deepEqual(Object.keys(await readLayouts(dir)), ["lineage"]);
  // A torn or hand-edited file never breaks the tab.
  writeFileSync(path.join(dir, "layout.json"), "{ not json");
  assert.deepEqual(await readLayouts(dir), {});
  assert.match(readFileSync(path.join(dir, "layout.json"), "utf8"), /not json/);
});

test("diagram layouts: only numbers survive cleaning", () => {
  assert.deepEqual(cleanLayouts({ k: { a: { x: "1", y: 2 }, b: { x: "no", y: 1 }, c: null }, j: 5, e: {} }), { k: { a: { x: 1, y: 2 } } });
});
