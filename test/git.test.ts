import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { branchOfTask, commitChanges, looseLines, parseDiff, taskCommits, taskOfBranch } from "../src/git";

function repo(): { dir: string; commit: (msg: string) => string; g: (...a: string[]) => string } {
  const dir = mkdtempSync(path.join(tmpdir(), "patchlens-git-"));
  const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  const commit = (msg: string) => { g("add", "-A"); g("commit", "-qm", msg); return g("rev-parse", "HEAD").trim(); };
  return { dir, commit, g };
}

test("branch names give the task", () => {
  assert.equal(taskOfBranch("SHOP-1234-split-weekly-pull"), "SHOP-1234");
  assert.equal(taskOfBranch("feature/SHOP-77-x"), "SHOP-77");
  assert.equal(taskOfBranch("master"), undefined);
  // His branch names: a person's prefix, lower case (2026-12-17).
  assert.equal(taskOfBranch("alex/shop-5143/cart-split-layer"), "SHOP-5143");
  assert.equal(taskOfBranch("alex/SHOP-4479-dsr"), "SHOP-4479");
  assert.equal(taskOfBranch("main"), undefined);
  assert.equal(taskOfBranch("v-2"), undefined);                     // one letter is no task key
  assert.equal(branchOfTask("alex/shop-5143/x", "SHOP-5143"), true);
  assert.equal(branchOfTask("alex/shop-5143/x", "SHOP-4479"), false);
});

test("parseDiff: added, deleted, renamed, hunks with and without counts", () => {
  const d = parseDiff([
    "diff --git a/n.py b/n.py", "new file mode 100644", "@@ -0,0 +1,3 @@",
    "diff --git a/old.py b/old.py", "deleted file mode 100644", "@@ -1,2 +0,0 @@",
    "diff --git a/a.py b/b.py", "similarity index 90%", "rename from a.py", "rename to b.py", "@@ -4 +4 @@",
  ].join("\n"));
  assert.deepEqual(d.map((f) => [f.status, f.oldPath, f.newPath]), [["added", undefined, "n.py"], ["deleted", "old.py", undefined], ["renamed", "a.py", "b.py"]]);
  assert.deepEqual(d[2].hunks[0], { oldStart: 4, oldLines: 1, newStart: 4, newLines: 1 });
});

test("commitChanges places each hunk in its symbol: added, changed, removed", async () => {
  const r = repo();
  writeFileSync(path.join(r.dir, "x.py"), "class A:\n    def run(self):\n        return 1\n\n\ndef gone():\n    pass\n");
  writeFileSync(path.join(r.dir, "tmp.py"), "x = 1\n");
  const base = r.commit("base");
  writeFileSync(path.join(r.dir, "x.py"), "class A:\n    def run(self):\n        return 2\n\n    def stop(self):\n        pass\n");
  rmSync(path.join(r.dir, "tmp.py"));
  const sha = r.commit("change");
  const ch = await commitChanges(r.dir, sha);
  const row = (c: (typeof ch)[0]) => `${c.kind} ${c.path} ${c.symbol ?? "-"} +${c.added} -${c.removed}`;
  assert.deepEqual(ch.map(row).sort(), [
    "added x.py A.stop +2 -0",
    "changed x.py A.run +1 -1",
    "removed tmp.py - +0 -1",
    "removed x.py gone +0 -2",
  ].sort());
  const commits = await taskCommits(r.dir, base);
  assert.deepEqual(commits.map((c) => c.subject), ["change"]);
});

test("commit message: paragraphs unwrapped, lists kept, trailers apart", async () => {
  const r = repo();
  writeFileSync(path.join(r.dir, "a.txt"), "x\n");
  r.g("add", "-A");
  r.g("commit", "-qm", "Subject line\n\nA paragraph that git\nwrapped at seventy-two.\n\n- one\n- two\n\nCo-Authored-By: X <x@example.com>");
  const { commitMessage } = await import("../src/git");
  const m = await commitMessage(r.dir, "HEAD");
  assert.deepEqual(m.body, ["A paragraph that git wrapped at seventy-two.", "- one\n- two"]);
  assert.deepEqual(m.trailers, ["Co-Authored-By: X <x@example.com>"]);
});

test("a lens's commits: by since, or by a branch named after the task — never just 'unpushed on main'", async () => {
  const r = repo();
  writeFileSync(path.join(r.dir, "a.py"), "x = 1\n");
  const base = r.commit("base");
  writeFileSync(path.join(r.dir, "a.py"), "x = 2\n");
  r.commit("work on main");
  const { lensCommits } = await import("../src/git");
  assert.deepEqual(await lensCommits(r.dir, "OMX-37", undefined), []);                 // main, no since
  assert.deepEqual((await lensCommits(r.dir, "OMX-37", base)).map((c) => c.subject), ["work on main"]);
  const end = r.g("rev-parse", "HEAD").trim();
  writeFileSync(path.join(r.dir, "a.py"), "x = 9\n");
  r.commit("the next task on main");
  assert.deepEqual((await lensCommits(r.dir, "OMX-37", base)).map((c) => c.subject), ["work on main", "the next task on main"]);
  assert.deepEqual((await lensCommits(r.dir, "OMX-37", base, end)).map((c) => c.subject), ["work on main"]);   // until: closed
  r.g("checkout", "-qb", "OMX-37-tracking");
  writeFileSync(path.join(r.dir, "a.py"), "x = 3\n");
  r.commit("on the task branch");
  assert.deepEqual((await lensCommits(r.dir, "OMX-37", undefined)).map((c) => c.subject), ["on the task branch"]);
  assert.deepEqual(await lensCommits(r.dir, "SHOP-1", undefined), []);                  // another task's lens
});

test("a fresh task branch with no commits yet has no task commits", async () => {
  const r = repo();
  writeFileSync(path.join(r.dir, "a.py"), "x = 1\n");
  r.commit("base on main");
  r.g("checkout", "-qb", "SBX-1-fresh");
  const { lensCommits } = await import("../src/git");
  assert.deepEqual(await lensCommits(r.dir, "SBX-1", undefined), []);
  writeFileSync(path.join(r.dir, "a.py"), "x = 2\n");
  r.commit("first on the task");
  assert.deepEqual((await lensCommits(r.dir, "SBX-1", undefined)).map((c) => c.subject), ["first on the task"]);
});

test("after a push the task's commits are still the task's, marked pushed", async () => {
  const r = repo();
  writeFileSync(path.join(r.dir, "a.py"), "x = 1\n");
  r.commit("base on main");
  const remote = mkdtempSync(path.join(tmpdir(), "patchlens-remote-"));
  execFileSync("git", ["init", "-q", "--bare", remote]);
  r.g("remote", "add", "origin", remote);
  r.g("push", "-q", "-u", "origin", "main");
  r.g("checkout", "-qb", "SBX-2-pushed");
  writeFileSync(path.join(r.dir, "a.py"), "x = 2\n");
  r.commit("task work");
  r.g("push", "-q", "-u", "origin", "SBX-2-pushed");
  const { lensCommits } = await import("../src/git");
  const list = await lensCommits(r.dir, "SBX-2", undefined);
  assert.deepEqual(list.map((c) => [c.subject, c.pushed]), [["task work", true]]);
});

test("file-level changes are not lost: binary, pure rename, ' b/' and non-ASCII paths, blank-line-only, merges", async () => {
  const { dir, commit, g } = repo();
  const { mkdirSync } = await import("node:fs");
  writeFileSync(path.join(dir, "img.bin"), Buffer.from([0, 1, 2, 3]));
  writeFileSync(path.join(dir, "old.py"), "def f():\n    return 1\n");
  mkdirSync(path.join(dir, "x b"), { recursive: true });
  writeFileSync(path.join(dir, "x b/y.py"), "def g():\n    return 1\n");
  writeFileSync(path.join(dir, "звіт.py"), "def h():\n    return 1\n");
  writeFileSync(path.join(dir, "blank.py"), "a = 1\n\nb = 2\n");
  commit("base");
  writeFileSync(path.join(dir, "img.bin"), Buffer.from([0, 9, 9, 9]));
  mkdirSync(path.join(dir, "moved"));
  g("mv", "old.py", "moved/old.py");
  writeFileSync(path.join(dir, "x b/y.py"), "def g():\n    return 2\n");
  writeFileSync(path.join(dir, "звіт.py"), "def h():\n    return 2\n");
  writeFileSync(path.join(dir, "blank.py"), "a = 1\n\n\nb = 2\n");
  const sha = commit("many");
  const ch = await commitChanges(dir, sha);
  const at = (p: string) => ch.filter((c) => c.path === p);
  assert.equal(at("img.bin").length, 1, JSON.stringify(ch));
  assert.equal(at("moved/old.py")[0]?.from, "old.py");
  assert.equal(at("x b/y.py")[0]?.symbol, "g");
  assert.equal(at("звіт.py")[0]?.symbol, "h");
  assert.equal(at("blank.py").length, 1);
  // A merge: its changes against the first parent.
  g("checkout", "-qb", "side", "HEAD~1");
  writeFileSync(path.join(dir, "side.py"), "def s():\n    return 1\n");
  commit("side");
  g("checkout", "-q", "main");
  g("merge", "-q", "--no-ff", "-m", "merge side", "side");
  const merged = await commitChanges(dir, g("rev-parse", "HEAD").trim());
  assert.ok(merged.some((c) => c.path === "side.py"), JSON.stringify(merged));
});

test("no default branch found: no task commits, never all history", async () => {
  const { dir, commit, g } = repo();
  writeFileSync(path.join(dir, "a.py"), "a = 1\n"); commit("one");
  g("branch", "-m", "main", "trunk");
  writeFileSync(path.join(dir, "a.py"), "a = 2\n"); commit("two");
  g("checkout", "-qb", "T-1-x");
  assert.deepEqual(await taskCommits(dir), []);
  // develop counts as a default branch.
  g("branch", "-m", "trunk", "develop");
  writeFileSync(path.join(dir, "a.py"), "a = 3\n"); commit("task");
  assert.deepEqual((await taskCommits(dir)).map((c) => c.subject), ["task"]);
});

test("a revision is never read as an option: --output=… writes nothing (S1)", async () => {
  const { commitChanges, fileDiffText } = await import("../src/git");
  const { mkdtempSync: mk, existsSync: ex } = await import("node:fs");
  const { spawnSync: sp } = await import("node:child_process");
  const { tmpdir: td } = await import("node:os");
  const p = await import("node:path");
  const repo = mk(p.join(td(), "patchlens-eoo-"));
  sp("git", ["-C", repo, "init", "-q"]);
  const target = p.join(repo, "written-by-git.txt");
  await commitChanges(repo, `--output=${target}`).catch(() => undefined);
  await fileDiffText(repo, `--output=${target}`, "x.py");
  assert.equal(ex(target), false);
});

test("looseLines: a file-level change's lines — outside every block, staged or committed (his report, 2026-12-17)", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "patchlens-loose-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(repo, "m.py"), "import a\n\n\ndef f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const now = "import a, b\n\n\ndef f():\n    return 2\n";
  writeFileSync(path.join(repo, "m.py"), now);
  g("add", "m.py");
  assert.deepEqual(await looseLines(repo, "staged", "m.py", now), [{ start: 1, end: 1 }]);   // the import, not f's body
  g("commit", "-qm", "two");
  const sha = g("rev-parse", "HEAD").stdout.trim();
  assert.deepEqual(await looseLines(repo, sha, "m.py", now), [{ start: 1, end: 1 }]);
});
