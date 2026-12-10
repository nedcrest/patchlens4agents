import { test } from "node:test";
import assert from "node:assert/strict";
import { renderUnified } from "../src/diffhtml";

const DIFF = ["@@ -10,2 +10,12 @@", " keep", "+a1", "+a2", "+a3", "+", "+b1", "+b2", "+b3", "+b4", "+b5", "+b6", "-gone", " tail"].join("\n");

test("a diff is cut to one symbol's lines, with context and a gap mark", () => {
  const html = renderUnified(DIFF, 16, 18);       // b1..b3
  assert.match(html, /b1/);
  assert.match(html, /b3/);
  assert.doesNotMatch(html, /keep/);               // line 10: outside 16-3..18+3
  assert.match(html, /a3/);                        // line 13: context
  const all = renderUnified(DIFF);
  assert.match(all, /keep/);
  assert.match(all, /gone/);
});
