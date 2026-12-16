import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { addApproval, judge, readApprovals } from "../src/approvals";

test("an approval holds for the HEADs he saw, and goes stale when one moves", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  assert.match(judge(await readApprovals(dir), "push", { "": "aaa111" }).why, /not approved/);
  await addApproval(dir, { kind: "push", at: "2026-12-10T19:00:00Z", heads: { "": "aaa1111111" }, commits: ["aaa1111"] });
  assert.equal(judge(await readApprovals(dir), "push", { "": "aaa1111111" }).ok, true);
  assert.match(judge(await readApprovals(dir), "push", { "": "bbb2222222" }).why, /moved on after the approval/);
  assert.match(judge(await readApprovals(dir), "push", { "": "aaa1111111", other: "ccc" }).why, /other was not part/);
  assert.match(judge(await readApprovals(dir), "pr", { "": "aaa1111111" }).why, /not approved/);  // push ≠ pr
});

test("a torn line is skipped, not fatal", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  writeFileSync(path.join(dir, "approvals.jsonl"), '{"kind":"push","at":"x","heads":{"":"abc"},"commits":[]}\n{"kind":"pu');
  assert.equal((await readApprovals(dir)).length, 1);
});

test("a commit approval is for exactly what was staged; a PR approval for exactly the text", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  await addApproval(dir, { kind: "commit", at: "t", heads: { "": "aaa" }, commits: [], index: { "": "tree1" }, indexKind: "ls-files-sha1" });
  await addApproval(dir, { kind: "pr", at: "t", heads: { "": "aaa" }, commits: [], text: "# Title\nbody" });
  const all = await readApprovals(dir);
  assert.equal(judge(all, "commit", { "": "aaa" }, { index: { "": "tree1" } }).ok, true);
  assert.match(judge(all, "commit", { "": "aaa" }, { index: { "": "tree2" } }).why, /staged in the repository changed/);
  assert.equal(judge(all, "pr", { "": "aaa" }, { text: "# Title\nbody" }).ok, true);
  assert.match(judge(all, "pr", { "": "aaa" }, { text: "# Title\nbody, edited" }).why, /PR text changed/);
});

test("nothing to compare is never ok; a PR approval needs its text, and a pr.md now", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  await addApproval(dir, { kind: "push", at: "t", heads: { "": "aaa" }, commits: [] });
  await addApproval(dir, { kind: "pr", at: "t", heads: { "": "aaa" }, commits: [] });
  const all = await readApprovals(dir);
  assert.match(judge(all, "push", {}).why, /no repository found/);
  assert.match(judge(all, "pr", { "": "aaa" }, { text: "# T" }).why, /carries no PR text/);
  await addApproval(dir, { kind: "pr", at: "t", heads: { "": "aaa" }, commits: [], text: "# T" });
  assert.match(judge(await readApprovals(dir), "pr", { "": "aaa" }, {}).why, /no pr.md now/);
});

test("an approval from an older PatchLens says so, rather than 'the staging changed'", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  await addApproval(dir, { kind: "commit", at: "t", heads: { "": "aaa" }, commits: [], index: { "": "efff1cd" } });
  assert.match(judge(await readApprovals(dir), "commit", { "": "aaa" }, { index: { "": "7f85e40" } }).why, /older PatchLens/);
});

test("a repository in what he approved and not found now is stale, never skipped (G4)", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  await addApproval(dir, { kind: "commit", at: "t", heads: { a: "aaa", b: "bbb" }, commits: [], index: { a: "t1", b: "t2" }, indexKind: "ls-files-sha1" });
  const all = await readApprovals(dir);
  assert.equal(judge(all, "commit", { a: "aaa", b: "bbb" }, { index: { a: "t1", b: "t2" } }).ok, true);
  assert.match(judge(all, "commit", { a: "aaa" }, { index: { a: "t1" } }).why, /b was part of the approval and is not found now/);
  assert.match(judge(all, "commit", { a: "aaa", b: "bbb" }, { index: { a: "t1" } }).why, /staging of b cannot be read now/);
});

test("a rejection holds until a later approval", () => {
  const heads = { "": "aaa1111111" };
  const ok = { kind: "push" as const, at: "t1", heads, commits: [] };
  const no = { kind: "push" as const, at: "t2", heads, commits: [], rejected: { reason: "wrong branch" } };
  const v = judge([ok, no], "push", heads);
  assert.deepEqual([v.ok, v.rejected, v.why], [false, "wrong branch", "rejected: wrong branch"]);
  assert.equal(judge([ok, no, { ...ok, at: "t3" }], "push", heads).ok, true);
});

test("a commit approval is used up by its commit; the whys are part of it; a reworked no is his turn", () => {
  const heads = { "": "aaa1111111" }, index = { "": "i1" };
  const ok = { kind: "commit" as const, at: "t1", heads, commits: [], index, indexKind: "ls-files-sha1" as const, pre: "p1" };
  assert.equal(judge([ok], "commit", heads, { index, pre: "p1" }).ok, true);
  // A1: committed past it — a new one waits; not "outdated".
  const next = judge([ok], "commit", { "": "bbb2222222" }, { index: { "": "i2" } });
  assert.deepEqual([next.ok, next.approval, /went into a commit/.test(next.why)], [false, undefined, true]);
  // A3: the whys changed after his Approve.
  assert.match(judge([ok], "commit", heads, { index, pre: "p2" }).why, /whys in precommit.yaml changed/);
  // A2/G1: a no stands while nothing changed; reworked once the staging did.
  const no = { ...ok, at: "t2", rejected: { reason: "split it" } };
  const v1 = judge([ok, no], "commit", heads, { index, pre: "p1" });
  assert.deepEqual([v1.rejected, v1.reworked], ["split it", undefined]);
  const v2 = judge([ok, no], "commit", heads, { index: { "": "i3" }, pre: "p1" });
  assert.deepEqual([v2.ok, v2.rejected, v2.reworked], [false, "split it", true]);
});
