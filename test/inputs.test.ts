import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { addInput, readInputs, updateInput } from "../src/inputs";

test("comments: appended, then marked seen and done with a reply — later lines update earlier ones", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-in-"));
  const a = await addInput(dir, { phase: "precommit", target: "chg:staged:x.py#f", where: "x.py › f", text: "Why two?" });
  await addInput(dir, { phase: "plan", target: "retry", where: "Retry per day", text: "Per hour instead?" });
  assert.deepEqual((await readInputs(dir)).map((x) => x.status), ["open", "open"]);
  assert.equal(await updateInput(dir, a.id, "seen"), true);
  assert.equal(await updateInput(dir, a.id, "done", "The caller counts pairs."), true);
  const got = (await readInputs(dir)).find((x) => x.id === a.id)!;
  assert.deepEqual([got.status, got.reply, got.text], ["done", "The caller counts pairs.", "Why two?"]);
  // When it was done: the tab shows it open until the task's next commit.
  assert.ok(got.doneAt && Date.parse(got.doneAt) >= Date.parse(got.at), got.doneAt);
  const seen = (await readInputs(dir)).find((x) => x.id !== a.id)!;
  assert.equal(seen.doneAt, undefined);
  assert.equal(await updateInput(dir, "nope", "done"), false);
});
