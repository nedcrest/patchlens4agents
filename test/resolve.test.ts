import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLens } from "../src/lens";
import { resolveInText } from "../src/resolve/resolve";

const tileOf = (yaml: string) => [...parseLens(`version: 1\ntitle: t\ngroups:\n  - title: g\n    tiles:\n      - ${yaml}\n`, "l.yaml").byId.values()][0];
const at = { file: "/b/x.py", shown: "x.py" };
const PY = "class A:\n    def run(self):\n        pass\n";

test("one core: server answer first, then parsing, range, whole file", () => {
  const sym = tileOf("{ title: a, summary: s, path: x.py, symbol: A.run }");
  assert.deepEqual(resolveInText(PY, at, sym, { start: 0, end: 0 }), { block: { start: 0, end: 0 }, via: "language server" });
  assert.deepEqual(resolveInText(PY, at, sym), { block: { start: 1, end: 2 }, via: "parsing" });
  assert.equal(resolveInText(PY, at, tileOf("{ title: a, summary: s, path: x.py }")).via, "whole file");
});

test("a range past the end is a problem in both the tab and check, shown clamped", () => {
  const r = resolveInText(PY, at, tileOf("{ title: a, summary: s, path: x.py, range: '2-40' }"));
  assert.deepEqual(r.block, { start: 1, end: 3 });
  assert.match(r.problem ?? "", /past the end of x\.py \(4 lines\)/);
  assert.match(r.warning ?? "", /this file has A, A\.run/);
});

test("a symbol not found: the problem names the closest, and the range is the fallback", () => {
  const r = resolveInText(PY, at, tileOf("{ title: a, summary: s, path: x.py, symbol: A.rn, range: '1-1' }"));
  assert.match(r.problem ?? "", /x\.py › A\.rn: symbol not found; did you mean A\.run\?/);
  assert.deepEqual([r.via, r.block], ["range", { start: 0, end: 0 }]);
});
