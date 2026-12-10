import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNote, missingWhys, noteText, parseNote, stagedDrift } from "../src/commits";

test("a rerun keeps the whys of changes still there and drops the rest", () => {
  const first = buildNote("abc", "", "s", [
    { path: "a.py", symbol: "f", kind: "changed", added: 1, removed: 1 },
    { path: "a.py", symbol: "g", kind: "added", added: 3, removed: 0 },
  ]);
  first.why = "Because.";
  first.changes[0].why = "f now retries per day.";
  first.changes[0].tile = "pull";
  const again = buildNote("abc", "", "s", [
    { path: "a.py", symbol: "f", kind: "changed", added: 2, removed: 1 },
    { path: "b.py", kind: "added", added: 9, removed: 0 },
  ], parseNote(noteText(first)).note);
  assert.equal(again.why, "Because.");
  assert.deepEqual(again.changes.map((c) => [c.path, c.symbol, c.why, c.tile, c.added]), [
    ["a.py", "f", "f now retries per day.", "pull", 2],
    ["b.py", undefined, "", undefined, 9],
  ]);
  assert.deepEqual(missingWhys(again), ["b.py"]);
});

test("a broken note says so instead of throwing", () => {
  assert.deepEqual(parseNote("commit: [").problems.length, 1);
  assert.match(parseNote("why: x\n").problems[0], /no 'commit'/);
  assert.match(parseNote("commit: a\nchanges: oops\n").problems[0], /should be a list/);
});

test("stagedDrift: what is staged but not described, and the reverse", () => {
  assert.equal(stagedDrift([{ path: "a.ts", symbol: "f" }], [{ path: "a.ts", symbol: "f" }]), "");
  assert.equal(stagedDrift([{ path: "a.ts", symbol: "f" }, { path: "b.ts" }], [{ path: "a.ts", symbol: "f" }, { path: "c.ts", symbol: "g" }]),
    "staged but not described: b.ts; described but not staged: c.ts › g");
});
