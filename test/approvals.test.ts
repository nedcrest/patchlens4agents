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
  assert.match(judge(await readApprovals(dir), "push", { "": "bbb2222222" }).why, /moved on after he approved/);
  assert.match(judge(await readApprovals(dir), "push", { "": "aaa1111111", other: "ccc" }).why, /other was not part/);
  assert.match(judge(await readApprovals(dir), "pr", { "": "aaa1111111" }).why, /not approved/);  // push ≠ pr
});

test("a torn line is skipped, not fatal", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-appr-"));
  writeFileSync(path.join(dir, "approvals.jsonl"), '{"kind":"push","at":"x","heads":{"":"abc"},"commits":[]}\n{"kind":"pu');
  assert.equal((await readApprovals(dir)).length, 1);
});
