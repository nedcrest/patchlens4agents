import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { forgetPrs, openPr, parseGh, recordPr } from "../src/prstate";

test("gh's answer: open, draft, merged, closed; nothing when gh says nothing", () => {
  assert.deepEqual(parseGh(JSON.stringify({ number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN", isDraft: true })),
    { url: "https://github.com/o/r/pull/7", number: 7, state: "open", draft: true, via: "gh" });
  assert.equal(parseGh(JSON.stringify({ url: "u", state: "MERGED" }))?.state, "merged");
  assert.equal(parseGh(JSON.stringify({ url: "u", state: "CLOSED" }))?.state, "closed");
  assert.equal(parseGh(undefined), undefined);
  assert.equal(parseGh("not json"), undefined);
});

test("an open PR: from gh for the branch, cached a minute; else the agent's record in the lens", async () => {
  forgetPrs();
  const lens = mkdtempSync(path.join(tmpdir(), "patchlens-pr-"));
  let asked = 0;
  const gh = async (args: string[]) => { asked++; return args.includes("feature") ? JSON.stringify({ number: 3, url: "https://x/pull/3", state: "OPEN", isDraft: false }) : undefined; };
  assert.equal((await openPr(lens, "/r", "feature", gh, 1000))?.number, 3);
  await openPr(lens, "/r", "feature", gh, 2000);
  assert.equal(asked, 1);                                          // cached
  await openPr(lens, "/r", "feature", gh, 70_000);
  assert.equal(asked, 2);                                          // a minute later, asked again
  assert.equal(await openPr(lens, "/r", "other", gh, 1000), undefined);
  await recordPr(lens, "https://github.com/o/r/pull/12", "other");
  // A record from another branch of the task does not stand for this one (fifth audit, F4).
  assert.equal(await openPr(lens, "/r", "third", gh, 1000), undefined);
  assert.deepEqual(await openPr(lens, "/r", "other", gh, 1000), { url: "https://github.com/o/r/pull/12", number: 12, state: "open", via: "lens" });
});
