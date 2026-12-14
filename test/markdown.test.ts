import { test } from "node:test";
import assert from "node:assert/strict";
import { md } from "../src/markdown";

test("lens markdown: web and mail links only, no raw HTML (S2)", () => {
  const out = md.render("[src/a.py](vscode://vscode.git/clone?url=x) [w](https://x.org) [m](mailto:a@b.c) [c](command:workbench.action.reloadWindow) <img src=x onerror=alert(1)>");
  assert.doesNotMatch(out, /href="vscode:|href="command:/);
  assert.match(out, /href="https:\/\/x\.org"/);
  assert.match(out, /href="mailto:a@b\.c"/);
  assert.match(out, /&lt;img/);
});
