import { test } from "node:test";
import assert from "node:assert/strict";
import { highlight } from "../src/highlight";

test("code is coloured and numbered from the file's own first line", async () => {
  const html = await highlight("def f():\n    return 1", "python", true, 41);
  assert.match(html, /data-n="41"/);
  assert.match(html, /data-n="42"/);
  assert.match(html, /style="color:#[0-9A-F]{6}"/i);
  assert.doesNotMatch(html, /<pre[^>]*style=/);   // the tab's background, not the theme's
});

test("kotlin, sql and an unknown language all render", async () => {
  for (const [code, lang] of [["fun a() = 1", "kotlin"], ["select 1 as x", "sql"], ["anything", "cobol"]]) {
    assert.match(await highlight(code, lang, false, 1), /<pre/);
  }
});
