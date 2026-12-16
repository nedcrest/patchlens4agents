import { test } from "node:test";
import assert from "node:assert/strict";
import { flowLayout, parseUses, resolveUse, type FlowNode } from "../src/flow";

const n = (id: string, path: string, symbol?: string, uses?: (string | { to: string; label?: string })[], extra: Partial<FlowNode> = {}): FlowNode =>
  ({ id, sha: "s1", path, symbol, uses: uses?.map((u) => (typeof u === "string" ? { to: u } : u)), ...extra });

test("parseUses takes strings and {to, label}", () => {
  assert.deepEqual(parseUses(["f", { to: "a.py#g", label: "reads" }, 3, ""]), [{ to: "f" }, { to: "a.py#g", label: "reads" }]);
  assert.deepEqual(parseUses("f"), [{ to: "f" }]);                       // one bare reference (fourth audit, D2)
  assert.deepEqual(parseUses({ to: "g", label: "calls" }), [{ to: "g", label: "calls" }]);
  assert.equal(parseUses(3), undefined);
});

test("resolveUse: symbol, last segment, path#symbol, file; the same commit first", () => {
  const a = n("a", "x.ts", "A.run"), b = n("b", "y.ts", "load"), c = n("c", "schema.sql");
  const b2 = { ...n("b2", "y.ts", "load"), sha: "s2" };
  const all = [a, b, c, b2];
  assert.equal(resolveUse("load", a, all)?.id, "b");
  assert.equal(resolveUse("run", b, all)?.id, "a");
  assert.equal(resolveUse("y.ts#load", a, all)?.id, "b");
  assert.equal(resolveUse("y.ts › load", { ...a, sha: "s2" }, all)?.id, "b2");
  assert.equal(resolveUse("schema.sql", a, all)?.id, "c");
  assert.equal(resolveUse("nothing", a, all), undefined);
});

test("flowLayout: what is used stands left; loose changes apart; unresolved named", () => {
  const nodes = [
    n("test", "t.py", "test_total", ["total"]),
    n("total", "r.py", "total", [{ to: "PRICE", label: "reads" }, "ghost"]),
    n("price", "c.py", "PRICE"),
    n("doc", "README.md"),
  ];
  const f = flowLayout(nodes);
  assert.deepEqual(f.columns, [["price"], ["total"], ["test"]]);
  assert.deepEqual(f.loose, ["doc"]);
  assert.deepEqual(f.edges.map((e) => `${e.from}>${e.to}:${e.label}`), ["test>total:uses", "total>price:reads"]);
  assert.deepEqual(f.unresolved, ["r.py › total → ghost"]);
});

test("flowLayout: analysis tile links relate their changes; a cycle does not hang", () => {
  const nodes = [n("a", "a.py", "a", undefined, { tile: "ta" }), n("b", "b.py", "b", ["a"], { tile: "tb" })];
  const f = flowLayout(nodes, new Map([["ta", [{ to: "tb", label: "feeds" }]]]));
  assert.equal(f.edges.length, 2);
  assert.equal(f.columns.flat().length, 2);
});
