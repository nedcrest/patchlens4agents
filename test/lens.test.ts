import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLens, parseRange } from "../src/lens";

test("ranges: object, 'a-b', single line, junk", () => {
  assert.deepEqual(parseRange({ start: 3, end: 9 }), { start: 3, end: 9 });
  assert.deepEqual(parseRange("12-40"), { start: 12, end: 40 });
  assert.deepEqual(parseRange("7"), { start: 7, end: 7 });
  assert.equal(parseRange("x"), undefined);
});

test("ids default to path#symbol, stay unique, nested tiles are indexed", () => {
  const lens = parseLens(JSON.stringify({
    version: 1, title: "t",
    groups: [{ title: "g", tiles: [
      { title: "a", summary: "s", path: "r/x.py", symbol: "A", tiles: [{ title: "m", summary: "s", path: "r/x.py", symbol: "A.m" }] },
      { title: "a again", summary: "s", path: "r/x.py", symbol: "A" },
    ] }],
  }));
  assert.deepEqual([...lens.byId.keys()], ["r/x.py#A", "r/x.py#A.m", "r/x.py#A~2"]);
  assert.equal(lens.groups[0].open, true);
  assert.deepEqual(lens.problems, []);
});

test("problems are collected, not thrown", () => {
  const lens = parseLens(JSON.stringify({
    version: 1, title: "t",
    groups: [{ title: "g", groups: [{ title: "inner" }], tiles: [
      { title: "p", summary: "s", status: "proposed", links: ["nowhere"] },
      { summary: "no title" },
    ] }],
  }));
  assert.equal(lens.groups[0].groups[0].open, false);
  assert.equal(lens.problems.length, 3, lens.problems.join("\n"));
});

test("not a lens at all throws", () => {
  assert.throws(() => parseLens("{}"));
});

test("a YAML lens: code in block scalars needs no escaping", () => {
  const yaml = [
    "version: 1",
    "title: t",
    "groups:",
    "  - title: g",
    "    tiles:",
    "      - title: p",
    "        summary: s",
    "        status: proposed",
    "        change:",
    "          new: |",
    '            def f(x: str = "a\\\\b"):',
    "                return x",
  ].join("\n");
  const lens = parseLens(yaml, "x/lens/analysis.yaml");
  const tile = [...lens.byId.values()][0];
  assert.equal(tile.change?.new, 'def f(x: str = "a\\\\b"):\n    return x\n');
  assert.deepEqual(lens.problems, []);
});
