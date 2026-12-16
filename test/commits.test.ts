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

test("a hand-written precommit.yaml keeps its whys", () => {
  // No 'commit', a path from the lens base, and path#symbol in one field.
  const text = [
    "why: Bump values",
    "changes:",
    "  - { path: r/m.py, symbol: a, why: A now ten }",
    "  - { path: m.py#b, why: B now twenty }",
    "  - { path: gone.py, symbol: z, why: Was here }",
  ].join("\n");
  assert.equal(parseNote(text).note, undefined);
  const old = parseNote(text, { commit: "staged" }).note;
  const note = buildNote("staged", "r", "s", [
    { path: "m.py", symbol: "a", kind: "changed", added: 1, removed: 1 },
    { path: "m.py", symbol: "b", kind: "changed", added: 1, removed: 1 },
  ], old);
  assert.equal(note.why, "Bump values");
  assert.deepEqual(note.changes.map((c) => c.why), ["A now ten", "B now twenty"]);
  // What matches nothing is kept, not dropped — and survives the next rerun.
  assert.deepEqual(note.unmatched?.map((c) => [c.path, c.symbol, c.why]), [["gone.py", "z", "Was here"]]);
  const again = buildNote("staged", "r", "s", [], parseNote(noteText(note)).note);
  assert.deepEqual(again.unmatched?.map((c) => c.why), ["A now ten", "B now twenty", "Was here"]);
  assert.match(noteText(note), /'unmatched'/);
  assert.doesNotMatch(noteText(again).split("unmatched:")[1], /kind:/);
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

test("driftAcross: staged in another repository of the lens is drift — he was never shown it (G2)", async () => {
  const { driftAcross } = await import("../src/commits");
  const pre = { repo: "a", changes: [{ path: "x.py", symbol: "f" }] };
  assert.equal(driftAcross([{ name: "a", staged: [{ path: "x.py", symbol: "f" }] }, { name: "b", staged: [] }], pre), "");
  assert.match(driftAcross([{ name: "a", staged: [{ path: "x.py", symbol: "f" }] }, { name: "b", staged: [{ path: "unseen.txt" }] }], pre),
    /^b has 1 staged change the pre-commit does not describe$/);
  assert.match(driftAcross([{ name: "a", staged: [] }], pre), /described but not staged: x\.py › f/);
});

test("a hand-written note loses nothing: a list why, a duplicate, a uses-only entry, one bare uses", () => {
  const text = [
    "commit: staged",
    "changes:",
    "  - path: m.py",
    "    symbol: a",
    "    why: [Fan-out, per supplier]",
    "  - { path: m.py, symbol: a, why: A second word on a }",
    "  - { path: m.py, symbol: b, uses: m.py#a }",
    "  - { path: gone.py, symbol: z, uses: [m.py#a] }",
  ].join("\n");
  const old = parseNote(text).note!;
  const note = buildNote("staged", "", "s", [
    { path: "m.py", symbol: "a", kind: "changed", added: 1, removed: 1 },
    { path: "m.py", symbol: "b", kind: "changed", added: 1, removed: 1 },
  ], old);
  assert.equal(note.changes[0].why, "Fan-out per supplier");
  assert.deepEqual(note.changes[1].uses, [{ to: "m.py#a" }]);
  assert.deepEqual(note.unmatched?.map((c) => [c.path, c.why, c.uses?.length ?? 0]).sort(), [["gone.py", "", 1], ["m.py", "A second word on a", 0]]);
});

test("a note that parses with problems names them — changes as a mapping, file for path", () => {
  assert.match(parseNote("commit: staged\nchanges:\n  a.sql: { why: x }\n").problems[0], /should be a list/);
  assert.match(parseNote("commit: staged\nchanges:\n  - { file: a.sql, why: x }\n").problems[0], /without a path/);
});
