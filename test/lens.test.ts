import { test } from "node:test";
import assert from "node:assert/strict";
import { isLensFile, parseLens, parseRange } from "../src/lens";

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

test("slips in single fields become problems; the rest of the lens survives", () => {
  const lens = parseLens([
    "version: 1", "title: t", "groups:", "  - title: g", "    tiles:",
    "      - { title: a, summary: s, links: ok, tags: x, details: 5 }",
    "      - { title: b, summary: s, status: proposed, change: { old: x } }",
    "      - { title: c, summary: s, path: x.py, symbol: 1.10, range: '0-3' }",
    "      - { title: d, summary: s, tiles: nope }",
    "      - { title: e, summary: s, symbol: f }",
    "      - { title: fine, summary: s, path: x.py, symbol: f }",
  ].join("\n"), "lens.yaml");
  assert.equal(lens.byId.size, 6);
  const p = lens.problems.join("\n");
  for (const want of ["'links' should be a list", "'tags' should be a list", "'details' should be text",
    "'change' needs 'new'", "proposed, but no 'change'", "'symbol' should be text", "quote it",
    "range '\"0-3\"' is not lines", "'tiles' should be a list", "has a symbol but no 'path'"]) {
    assert.ok(p.includes(want), `missing: ${want}\n${p}`);
  }
  const fine = [...lens.byId.values()].find((t) => t.title === "fine")!;
  assert.equal(fine.symbol, "f");
});

test("third audit C1/C2: a YAML alias loop is refused, not a stack overflow; repos: as text is dropped, not a crash", async () => {
  const { parseLens: pl } = await import("../src/lens");
  assert.throws(() => pl("version: 1\ntitle: t\ngroups: [&g {title: g, groups: [*g]}]\n", "x.yaml"), /refers to its own ancestor/);
  const lens = pl("version: 1\ntitle: t\nrepos: code\ngroups:\n  - title: g\n    tiles: []\n", "x.yaml");
  assert.deepEqual(lens.repos, []);
  assert.ok(lens.problems.some((p) => /repos/.test(p)), lens.problems.join("; "));
});

test("lang: the prose language is read, blank means default", () => {
  const base = { version: 1, title: "t", groups: [{ title: "g", tiles: [{ title: "a", summary: "s" }] }] };
  assert.equal(parseLens(JSON.stringify({ ...base, lang: " uk " })).lang, "uk");
  assert.equal(parseLens(JSON.stringify({ ...base, lang: "" })).lang, undefined);
  assert.equal(parseLens(JSON.stringify(base)).lang, undefined);
  assert.deepEqual(parseLens(JSON.stringify({ ...base, lang: "uk" })).problems, []);
});

test("the files the tab and the CLI keep beside a lens are not lenses (docs audit, 0.2.1)", () => {
  for (const f of ["layout.json", "pr.json", "precommit.yaml"]) assert.equal(isLensFile(f), false, f);
  for (const f of ["analysis.yaml", "lens.json", "plan.yml"]) assert.equal(isLensFile(f), true, f);
});
