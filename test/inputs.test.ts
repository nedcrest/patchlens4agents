import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { addInput, hisTurns, readInputs, replyInput, resolveInput, updateInput } from "../src/inputs";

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

test("a comment is a conversation: his reply reopens it, resolve settles it", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-th-"));
  const a = await addInput(dir, { phase: "precommit", target: "commit:staged", where: "the commit", text: "Why one commit, not two?" });
  const t0 = hisTurns(await readInputs(dir)).get(a.id);
  await updateInput(dir, a.id, "seen", "Both halves change one query.");
  let got = (await readInputs(dir))[0];
  assert.deepEqual([got.status, got.reply, got.thread.map((m) => m.by)], ["seen", "Both halves change one query.", ["agent"]]);
  assert.equal(await replyInput(dir, a.id, "Still: split the tests out."), true);
  got = (await readInputs(dir))[0];
  assert.equal(got.status, "open");                                   // his turn ended, the agent's begins
  assert.deepEqual(got.thread.map((m) => [m.by, m.text]), [["agent", "Both halves change one query."], ["you", "Still: split the tests out."]]);
  assert.ok(hisTurns(await readInputs(dir)).get(a.id)! > t0!);         // wait wakes on this
  await updateInput(dir, a.id, "done", "Split into two commits.");
  got = (await readInputs(dir))[0];
  assert.deepEqual([got.status, !!got.resolved], ["done", false]);    // the agent's done: still his to resolve
  await resolveInput(dir, a.id);
  got = (await readInputs(dir))[0];
  assert.deepEqual([got.status, got.resolved, got.thread.length, got.text], ["done", true, 3, "Why one commit, not two?"]);
  await replyInput(dir, a.id, "One more thing.");                      // a reply reopens even a resolved one
  got = (await readInputs(dir))[0];
  assert.deepEqual([got.status, got.resolved], ["open", false]);
  assert.equal(await replyInput(dir, "nope", "x"), false);
});

test("the old shape — an update with a reply and no thread — reads as the agent's answer", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-old-"));
  appendFileSync(path.join(dir, "inputs.jsonl"),
    JSON.stringify({ id: "c1", at: "t", phase: "plan", target: "x", where: "x", text: "Q?", status: "open" }) + "\n" +
    JSON.stringify({ id: "c1", status: "done", reply: "A.", doneAt: "t2" }) + "\n");
  const got = (await readInputs(dir))[0];
  assert.deepEqual([got.status, got.reply, got.thread], ["done", "A.", [{ by: "agent", text: "A.", at: "t2" }]]);
});

test("a comment on a selection of the PR text keeps the words selected", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-pr-"));
  await addInput(dir, { phase: "pr", target: "pr", where: "the PR text", quote: "rounds once at the end", text: "Say why once, not per line." });
  const got = (await readInputs(dir))[0];
  assert.deepEqual([got.phase, got.quote, got.status, got.thread], ["pr", "rounds once at the end", "open", []]);
});
