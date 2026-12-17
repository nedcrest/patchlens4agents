// End to end: build the CLI, run it on a lens in a temp folder, read its output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { buildSync } from "esbuild";
import { indexOf } from "../src/git";
import { parseNote } from "../src/commits";

const root = path.resolve(__dirname, "..");
const cli = path.join(mkdtempSync(path.join(tmpdir(), "patchlens-cli-")), "patchlens.js");
buildSync({ entryPoints: [path.join(root, "src/cli.ts")], outfile: cli, bundle: true, platform: "node", format: "cjs", logLevel: "error" });

function layout(lensYaml: string): string {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-base-"));
  mkdirSync(path.join(base, "repo"), { recursive: true });
  writeFileSync(path.join(base, "repo/x.py"), "class Loader:\n    def login(self):\n        pass\n");
  writeFileSync(path.join(base, "repo/page.html"), "<p>\n{% block content %}\nx\n{% endblock %}\n");
  writeFileSync(path.join(base, "repo/plain.html"), "<p>a</p>\n<p>b</p>\n");
  const lens = path.join(base, ".analysis/T-1-x/lens");
  mkdirSync(lens, { recursive: true });
  writeFileSync(path.join(lens, "analysis.yaml"), lensYaml);
  return lens;
}

const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

const head = "version: 1\ntitle: t\ngroups:\n  - title: g\n    tiles:\n";

test("check: a clean lens counts every resolved tile, warns about ranges only where a symbol exists", () => {
  const lens = layout(head + [
    "      - { title: a, summary: s, path: repo/x.py, symbol: Loader.login }",
    "      - { title: b, summary: s, path: repo/page.html, range: '2-3' }",
    "      - { title: c, summary: s, path: repo/plain.html, range: '1-2' }",
    "      - { title: d, summary: s, path: repo/x.py }",
  ].join("\n") + "\n");
  const r = run("check", lens);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /4 resolved, 0 problems, 1 warning\b/);
  assert.match(r.stdout, /b: located by range .* has content/);
});

test("check: problems are named, with a suggestion, and fail the run", () => {
  const lens = layout(head + [
    "      - { title: a, summary: s, path: repo/x.py, symbol: Loader.logn }",
    "      - { title: b, summary: s, path: repo/gone.py, links: [nowhere] }",
    "      - { title: c, summary: s, colour: red }",
    "      - { title: d, summary: s, path: repo/new.py, status: proposed, change: { why: w, new: x } }",
  ].join("\n") + "\n");
  const r = run("check", lens);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /did you mean Loader\.login\?/);
  assert.match(r.stdout, /gone\.py: file not found \([^)]*\)\n/);
  assert.match(r.stdout, /new\.py: file not found .* a new file\? drop `path`/);
  assert.match(r.stdout, /link to 'nowhere'/);
  assert.match(r.stdout, /additional properties 'colour'/);
});

test("where and init: a new task folder, then the existing one", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-where-"));
  mkdirSync(path.join(base, ".analysis"));
  const root = path.join(base, ".analysis");
  assert.match(run("where", "SHOP-9", "demo", "--root", root).stdout, /SHOP-9-demo\/lens {2}\(new\)/);
  const init = run("init", "SHOP-9", "demo", "--root", root);
  assert.equal(init.status, 0, init.stderr);
  assert.equal(run("where", "SHOP-9", "--root", root).stdout.trim(), path.join(root, "SHOP-9-demo/lens"));
  assert.equal(run("check", path.join(root, "SHOP-9-demo")).status, 0);
  assert.equal(run("init", "SHOP-9", "demo", "--root", root).status, 1);   // never overwrites
  assert.equal(run("init", "SHOP-10", "uk", "--root", root, "--lang", "uk").status, 0);
  assert.match(readFileSync(path.join(root, "SHOP-10-uk/lens/analysis.yaml"), "utf8"), /^lang: "uk"/m);
  assert.equal(run("check", path.join(root, "SHOP-10-uk")).status, 0);
  // Flags with a value take the next word as it is (fourth audit, P1).
  assert.equal(run("init", "SHOP-11", "en", "--root", root, "--lang", "").status, 0);   // English, over git config
  assert.doesNotMatch(readFileSync(path.join(root, "SHOP-11-en/lens/analysis.yaml"), "utf8"), /^lang:/m);
  const typo = run("init", "SHOP-12", "x", "--root", root, "--lang", "true");
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /not a language tag/);
  const bare = run("inputs", "done", "c1", "--reply");
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /--reply needs a value/);
});

test("paths outside the base are refused; a symlinked .analysis keeps its logical base", () => {
  const lens = layout(head + "      - { title: a, summary: s, path: ../../../../../../etc/passwd, range: '1-1' }\n");
  const r = run("check", lens);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /outside .* paths start at the folder holding \.analysis/);
  assert.doesNotMatch(r.stdout, /root:/);

  // .analysis as a symlink into a notes folder elsewhere, as in his setup.
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-link-"));
  const notes = mkdtempSync(path.join(tmpdir(), "patchlens-notes-"));
  mkdirSync(path.join(base, "repo"));
  writeFileSync(path.join(base, "repo/x.py"), "def f():\n    pass\n");
  mkdirSync(path.join(notes, "T-3-x/lens"), { recursive: true });
  writeFileSync(path.join(notes, "T-3-x/lens/analysis.yaml"), head + "      - { title: f, summary: s, path: repo/x.py, symbol: f }\n");
  symlinkSync(notes, path.join(base, ".analysis"));
  const viaLink = spawnSync(process.execPath, [cli, "check"], { cwd: path.join(base, ".analysis/T-3-x"), env: { ...process.env, PWD: path.join(base, ".analysis/T-3-x") }, encoding: "utf8" });
  assert.equal(viaLink.status, 0, viaLink.stdout);
});

test("where ignores a stray file named like the task", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-stray-"));
  mkdirSync(path.join(base, ".analysis"));
  writeFileSync(path.join(base, ".analysis/T-2-notes.md"), "x");
  const r = run("where", "T-2", "real", "--root", path.join(base, ".analysis"));
  assert.match(r.stdout, /T-2-real\/lens {2}\(new\)/);
});

test("hooks: installed, they remind at commit and push, and never block", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-hooks-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8", env: { ...process.env, PATH: binPath } });
  // `patchlens` on PATH for the hooks: this test's build.
  const bin = mkdtempSync(path.join(tmpdir(), "patchlens-bin-"));
  writeFileSync(path.join(bin, "patchlens"), `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 });
  const binPath = `${bin}:${process.env.PATH}`;
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  g("checkout", "-qb", "SHOP-5-demo");
  mkdirSync(path.join(base, ".analysis/SHOP-5-demo/lens"), { recursive: true });
  // The lens names its task, and the branch is named after it: that is what
  // makes the branch's commits the task's.
  writeFileSync(path.join(base, ".analysis/SHOP-5-demo/lens/analysis.yaml"), head.replace("title: t", "task: SHOP-5\ntitle: t") +
    "      - { title: f, summary: s, path: x.py, symbol: f }\n      - { title: orders model, summary: s, dbt: orders }\n");
  mkdirSync(path.join(base, "models"), { recursive: true });
  writeFileSync(path.join(base, ".git/info/exclude"), ".analysis\n");
  const inst = spawnSync(process.execPath, [cli, "hooks", "install"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(inst.status, 0, inst.stderr);
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n\n\ndef g():\n    pass\n");
  writeFileSync(path.join(base, "models/orders.sql"), "select 1\n");
  g("add", "-A");
  const commit = g("commit", "-m", "change f, add g");
  assert.equal(commit.status, 0);                                   // a reminder, never a gate
  assert.match(commit.stderr, /PatchLens · staged 3 changes; touches orders model, f/);   // a dbt: tile is found by its file
  assert.match(commit.stderr, /not in the lens: x\.py › g\n/);
  assert.match(commit.stderr, /commit NOT approved in the lens — not approved/);
  assert.match(commit.stderr, /has no note yet: patchlens note-commit/);
  const bare = mkdtempSync(path.join(tmpdir(), "patchlens-remote-"));
  spawnSync("git", ["init", "-q", "--bare", bare]);
  g("remote", "add", "origin", bare);
  const push = g("push", "-q", "-u", "origin", "SHOP-5-demo");
  assert.equal(push.status, 0, push.stderr);                       // never blocks
  assert.match(push.stderr, /whys owed before this push: .*\(no note\)/);
});

test("note-commit: the commit's why starts from its message; a written why is kept", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-msg-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  mkdirSync(path.join(base, ".analysis/T-1-x/lens"), { recursive: true });
  writeFileSync(path.join(base, ".analysis/T-1-x/lens/analysis.yaml"), head + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py"); g("commit", "-qm", "Change f\n\nf returns two now, because\nthe caller counts pairs.\n\nCo-Authored-By: X <x@example.com>");
  const env = { ...process.env, PWD: base };
  const r = spawnSync(process.execPath, [cli, "note-commit", "--lens", ".analysis/T-1-x"], { cwd: base, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const file = r.stdout.split("\n")[0];
  const text = readFileSync(file, "utf8");
  assert.match(text, /^why: f returns two now, because the caller counts pairs\.$/m);
  writeFileSync(file, text.replace(/^why: .*$/m, "why: My own words."));
  spawnSync(process.execPath, [cli, "note-commit", "--lens", ".analysis/T-1-x"], { cwd: base, env, encoding: "utf8" });
  assert.match(readFileSync(file, "utf8"), /^why: My own words\.$/m);
});

test("precommit: whys written before the commit move into its note", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-pre-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const lensDir = path.join(base, ".analysis/T-2-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py");
  const env = { ...process.env, PWD: base };
  const run2 = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", ".analysis/T-2-x"], { cwd: base, env, encoding: "utf8" });
  const pre = run2("precommit");
  assert.equal(pre.status, 0, pre.stderr);
  const preFile = path.join(lensDir, "precommit.yaml");
  writeFileSync(preFile, readFileSync(preFile, "utf8")
    .replace(/^why: ""$/m, "why: Pairs, not singles.")                       // the commit's
    .replace(/^(\s+)why: ""$/m, "$1why: f returns two for the pair count")); // the change's
  assert.match(readFileSync(preFile, "utf8"), /f returns two/);
  assert.equal(run2("check").status, 0);                        // precommit.yaml is not taken for a lens
  g("commit", "-qm", "Two");
  const note = run2("note-commit");
  assert.equal(note.status, 0, note.stderr);
  const noteText = readFileSync(note.stdout.split("\n")[0], "utf8");
  assert.match(noteText, /^why: Pairs, not singles\.$/m);                    // not the message
  assert.match(noteText, /why: f returns two for the pair count/);
  assert.ok(!existsSync(preFile), "the pre-commit file is gone once committed");
});

test("precommit: a hand-written file that does not parse is never overwritten", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-prebad-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const lensDir = path.join(base, ".analysis/T-8-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py");
  const env = { ...process.env, PWD: base };
  const run2 = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", ".analysis/T-8-x"], { cwd: base, env, encoding: "utf8" });
  const preFile = path.join(lensDir, "precommit.yaml");
  // An unquoted ': ' inside a why: the YAML does not parse.
  const bad = "commit: staged\nwhy: Pairs\nchanges:\n  - path: x.py\n    symbol: f\n    uses: [{ to: g, label: calls }]\n    why: Tests f — unique (a, b): after the fan-out\n";
  writeFileSync(preFile, bad);
  const pre = run2("precommit");
  assert.equal(pre.status, 1);
  assert.match(pre.stderr, /does not read cleanly, so it was left as it is/);
  assert.equal(readFileSync(preFile, "utf8"), bad);
  assert.equal(run2("check").status, 1);                        // check names it too
  assert.equal(run2("wait", "--for", "commit", "--timeout", "2s").status, 2);   // nothing he could approve: no waiting
  g("commit", "-qm", "Two");
  const note = run2("note-commit");
  assert.equal(note.status, 1);
  assert.equal(readFileSync(preFile, "utf8"), bad);             // note-commit does not eat it either
  // It parses, but would not read back whole (changes as a mapping): refused too.
  g("reset", "-q", "--soft", "HEAD~1");
  const mapping = "commit: staged\nwhy: Pairs\nchanges:\n  x.py: { why: Returns two }\n";
  writeFileSync(preFile, mapping);
  const pre2 = run2("precommit");
  assert.equal(pre2.status, 1);
  assert.match(pre2.stderr, /should be a list/);
  assert.equal(readFileSync(preFile, "utf8"), mapping);
});

test("approved commit: the CLI judges his approval against the staged tree", async () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-ac-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const lensDir = path.join(base, ".analysis/T-3-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py");
  const run3 = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", ".analysis/T-3-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(run3("approved", "commit").status, 1);                       // not approved yet
  const tree = (await indexOf(base, []))[""], headSha = g("rev-parse", "HEAD").stdout.trim();
  writeFileSync(path.join(lensDir, "approvals.jsonl"), JSON.stringify({ kind: "commit", at: "t", heads: { "": headSha }, commits: [], index: { "": tree }, indexKind: "ls-files-sha1" }) + "\n");
  assert.equal(run3("approved", "commit").status, 0);                       // exactly what he saw
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 3\n");
  g("add", "x.py");
  const after = run3("approved", "commit");
  assert.equal(after.status, 7);                                            // staged something else: stale
  assert.match(after.stdout, /staged .* changed after the approval/);
});

test("wait: wakes on his approval, on a new comment, and gives up at the timeout", async () => {
  const { spawn } = await import("node:child_process");
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-wait-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const lensDir = path.join(base, ".analysis/T-4-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py");
  const waitFor = (...extra: string[]) => new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = spawn(process.execPath, [cli, "wait", "--for", "commit", "--lens", ".analysis/T-4-x", ...extra], { cwd: base, env: { ...process.env, PWD: base } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("exit", (code) => resolve({ code, out }));
  });

  // A comment while waiting: exit 4, with the comment.
  const w1 = waitFor("--timeout", "20s");
  setTimeout(() => writeFileSync(path.join(lensDir, "inputs.jsonl"),
    JSON.stringify({ id: "c1", at: "t", phase: "precommit", target: "x", where: "x.py › f", text: "why two?", status: "open" }) + "\n"), 1200);
  const r1 = await w1;
  assert.equal(r1.code, 4, r1.out);
  assert.match(r1.out, /^COMMENT — NOT AN APPROVAL/m);
  assert.match(r1.out, /c1 .*why two\?/);
  assert.match(r1.out, /^next: patchlens inputs reply c1 "…"/m);                 // the exact next command (idea 40)

  // The agent answers; his reply to that answer wakes the next wait too.
  const reply = spawnSync(process.execPath, [cli, "inputs", "reply", "c1", "Pairs, see the caller.", "--lens", ".analysis/T-4-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(reply.status, 0, reply.stderr);
  const w1b = waitFor("--timeout", "20s");
  setTimeout(() => appendFileSync(path.join(lensDir, "inputs.jsonl"),
    JSON.stringify({ id: "c1", status: "open", add: { by: "you", text: "which caller?", at: "t3" } }) + "\n"), 1200);
  const r1b = await w1b;
  assert.equal(r1b.code, 4, r1b.out);
  assert.match(r1b.out, /c1 .*he replied: which caller\?/);
  // Not answered yet: the next wait wakes at once, whatever else (fourth audit, G3).
  const r1c = await waitFor("--timeout", "20s");
  assert.equal(r1c.code, 4, r1c.out);
  spawnSync(process.execPath, [cli, "inputs", "reply", "c1", "The receipt's caller.", "--lens", ".analysis/T-4-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });

  // His approval while waiting: exit 0.
  const w2 = waitFor("--timeout", "20s");
  const tree = (await indexOf(base, []))[""], headSha = g("rev-parse", "HEAD").stdout.trim();
  setTimeout(() => writeFileSync(path.join(lensDir, "approvals.jsonl"),
    JSON.stringify({ kind: "commit", at: "t", heads: { "": headSha }, commits: [], index: { "": tree }, indexKind: "ls-files-sha1" }) + "\n"), 1200);
  const r2 = await w2;
  assert.equal(r2.code, 0, r2.out);
  assert.match(r2.out, /^APPROVED commit — a wake-up, not a licence/m);
  assert.doesNotMatch(r2.out, /still open/);                                    // c1 answered before waiting

  // Something else staged: the approval is stale, so it waits — and times out.
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 3\n");
  g("add", "x.py");
  const r3 = await waitFor("--timeout", "2s");
  assert.equal(r3.code, 3, r3.out);
  assert.match(r3.out, /^TIMEOUT/m);
  // His "Reject" while waiting: exit 6, with his reason; approved says so too.
  const w4 = waitFor("--timeout", "20s");
  const tree3 = (await indexOf(base, []))[""];
  setTimeout(() => appendFileSync(path.join(lensDir, "approvals.jsonl"),
    JSON.stringify({ kind: "commit", at: "t2", heads: { "": headSha }, commits: [], index: { "": tree3 }, indexKind: "ls-files-sha1", rejected: { reason: "split the tests out" } }) + "\n"), 1200);
  const r4 = await w4;
  assert.equal(r4.code, 6, r4.out);
  assert.match(r4.out, /^REJECTED commit — he said no: split the tests out/m);
  const j = JSON.parse(spawnSync(process.execPath, [cli, "approved", "commit", "--json", "--lens", ".analysis/T-4-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" }).stdout);
  assert.deepEqual([j.stage, j.code, j.ok, j.reason, j.reworked], ["commit", 6, false, "split the tests out", false]);
  const jw = await waitFor("--timeout", "5s", "--json");
  assert.equal(jw.code, 6);
  assert.deepEqual(JSON.parse(jw.out).event, "rejected");
  const ap = spawnSync(process.execPath, [cli, "approved", "commit", "--lens", ".analysis/T-4-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(ap.status, 6);                                               // the same code as wait
  assert.match(ap.stdout, /✗ commit: rejected: split the tests out/);
  // A no that still stands wakes the next wait at once — the agent may have
  // woken on a comment sent with it (fourth audit, G1).
  const r5 = await waitFor("--timeout", "5s");
  assert.equal(r5.code, 6, r5.out);
  // Reworked (something else staged): his turn again — wait for his next word.
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 4\n");
  g("add", "x.py");
  const r6 = await waitFor("--timeout", "2s");
  assert.equal(r6.code, 3, r6.out);
  const ap2 = spawnSync(process.execPath, [cli, "approved", "commit", "--lens", ".analysis/T-4-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.match(ap2.stdout, /reworked since he rejected it \("split the tests out"\)/);
  assert.equal(ap2.status, 1);                                              // his turn: not approved yet
});


test("approvals bind real repositories: a symlinked base and .analysis in a subfolder are still judged", async () => {
  const real = mkdtempSync(path.join(tmpdir(), "patchlens-real-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", real, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(real, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  g("remote", "add", "origin", "https://example.com/x.git");     // somewhere to push: else nothing is ever approved
  const old = g("rev-parse", "HEAD").stdout.trim();
  // .analysis in a subfolder of the repository, reached through a symlink.
  mkdirSync(path.join(real, "docs/.analysis/T-5-x/lens"), { recursive: true });
  writeFileSync(path.join(real, "docs/.analysis/T-5-x/lens/analysis.yaml"), head + "      - { title: n, summary: s }\n");
  writeFileSync(path.join(real, "docs/.analysis/T-5-x/lens/approvals.jsonl"), JSON.stringify({ kind: "push", at: "t", heads: { "": old }, commits: [] }) + "\n");
  const link = path.join(mkdtempSync(path.join(tmpdir(), "patchlens-link-")), "repo");
  symlinkSync(real, link);
  const cwd = path.join(link, "docs");
  const ask = () => spawnSync(process.execPath, [cli, "approved", "push", "--lens", ".analysis/T-5-x"], { cwd, env: { ...process.env, PWD: cwd }, encoding: "utf8" });
  assert.equal(ask().status, 0, ask().stdout);                     // the HEAD he saw
  writeFileSync(path.join(real, "x.py"), "def f():\n    return 2\n");
  g("commit", "-qam", "later");
  const r = ask();
  assert.equal(r.status, 7, r.stdout);                             // stale (7) — not "nothing to compare"
  assert.match(r.stdout, /moved on after the approval/);
});

test("the branch name wins over git config patchlens.lens", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-order-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "x = 1\n"); g("add", "-A"); g("commit", "-qm", "base");
  for (const t of ["OMX-3-old", "OMX-7-new"]) {
    mkdirSync(path.join(base, `.analysis/${t}/lens`), { recursive: true });
    writeFileSync(path.join(base, `.analysis/${t}/lens/analysis.yaml`), head.replace("title: t", `task: ${t.slice(0, 5)}\ntitle: ${t}`) + "      - { title: n, summary: s }\n");
  }
  g("config", "patchlens.lens", ".analysis/OMX-3-old");
  g("checkout", "-qb", "OMX-7-new");
  const r = spawnSync(process.execPath, [cli, "commits"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.match(r.stdout, /no commits on the task yet/);           // OMX-7's lens, its own branch
  assert.doesNotMatch(r.stdout, /not named after OMX-3/);
});

test("note-commit carries the pre-commit whys only into the commit just made", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-nc-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n"); g("add", "-A"); g("commit", "-qm", "base");
  const older = g("rev-parse", "--short", "HEAD").stdout.trim();
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n"); g("add", "-A"); g("commit", "-qm", "two");
  mkdirSync(path.join(base, ".analysis/T-9-x/lens"), { recursive: true });
  writeFileSync(path.join(base, ".analysis/T-9-x/lens/analysis.yaml"), head + "      - { title: n, summary: s }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 3\n"); g("add", "-A");
  const run = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", ".analysis/T-9-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  run("precommit");
  const pre = path.join(base, ".analysis/T-9-x/lens/precommit.yaml");
  writeFileSync(pre, readFileSync(pre, "utf8").replace(/why: ""/g, 'why: "MY CAREFUL WHY"'));
  const r = run("note-commit", older);
  assert.match(r.stdout, /not carried into/);
  assert.ok(existsSync(pre));
  assert.doesNotMatch(readFileSync(path.join(base, `.analysis/T-9-x/lens/commits/${older}.yaml`), "utf8"), /MY CAREFUL WHY/);
});

test("check: a dbt model name used twice warns once and says which file the lens shows; path: silences it", () => {
  const lens = layout(head + [
    "      - { title: a, summary: s, dbt: orders }",
    "      - { title: b, summary: s, dbt: orders, symbol: paid }",
    "      - { title: c, summary: s, dbt: stg }",
  ].join("\n") + "\n");
  const base = path.resolve(lens, "../../..");
  for (const f of ["shop/models/orders.sql", "pkg/models/orders.sql", "shop/models/stg.sql", "shop/seeds/stg.csv"]) {
    mkdirSync(path.dirname(path.join(base, f)), { recursive: true });
    writeFileSync(path.join(base, f), "with paid as (select 1)\nselect * from paid\n");
  }
  const r = run("check", lens);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const warns = r.stdout.split("\n").filter((l) => l.includes("is the name of"));
  assert.equal(warns.length, 1, r.stdout);   // once per name, not per tile; a seed with a model's name is not a second model
  assert.match(warns[0], /dbt 'orders' is the name of 2 models: pkg\/models\/orders\.sql, shop\/models\/orders\.sql — the lens shows pkg\/models\/orders\.sql; write 'path:'/);

  writeFileSync(path.join(lens, "analysis.yaml"), head + "      - { title: a, summary: s, path: shop/models/orders.sql }\n");
  assert.doesNotMatch(run("check", lens).stdout, /is the name of/);
});

test("check: no repository found is a warning once the lens does git work, a note before", () => {
  const lens = layout(head + "      - { title: a, summary: s, path: repo/x.py, symbol: Loader.login }\n");
  const base = path.resolve(lens, "../../..");
  mkdirSync(path.join(base, "svc/.git"), { recursive: true });   // looks like a repository to the hint
  let r = run("check", lens);
  assert.match(r.stdout, /note: no git repository found: .* has no 'repos:'/);
  assert.match(r.stdout, /0 warnings/);
  writeFileSync(path.join(lens, "precommit.yaml"), "version: 1\ncommit: staged\nchanges: []\n");
  r = run("check", lens);
  assert.match(r.stdout, /⚠ no git repository found: .* List the task's repositories: repos: \[svc\]/);
});

test("--version prints the build; unbundled it is dev", () => {
  const r = run("--version");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^patchlens (dev|[0-9a-f]{10})\n$/);
});

test("place + init: with no .analysis, init asks for a choice, then makes it in the repository (hidden from git) or beside it", () => {
  const top = mkdtempSync(path.join(tmpdir(), "patchlens-place-"));
  const repo = path.join(top, "svc");
  mkdirSync(repo);
  spawnSync("git", ["init", "-q", repo]);
  const env = { ...process.env, PATCHLENS_CONFIG: path.join(top, "config.json"), PWD: repo };
  const pl = (...a: string[]) => spawnSync(process.execPath, [cli, ...a], { cwd: repo, env, encoding: "utf8" });

  let r = pl("init", "T-1", "x");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /patchlens place repo .* \| patchlens place beside/);
  assert.match(pl("place").stdout, /not chosen yet/);

  assert.equal(pl("place", "nowhere").status, 2);
  assert.equal(pl("place", "repo").status, 0);
  assert.match(pl("place").stdout, /^repo /);
  r = pl("init", "T-1", "x");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(repo, ".analysis/T-1-x/lens/analysis.yaml"));
  assert.match(readFileSync(path.join(repo, ".git/info/exclude"), "utf8"), /^\.analysis\/$/m);
  assert.equal(spawnSync("git", ["-C", repo, "status", "--porcelain"], { encoding: "utf8" }).stdout, "");   // git does not see it
  r = pl("init", "T-2", "y");                                        // the second one: no second exclude line
  assert.equal(readFileSync(path.join(repo, ".git/info/exclude"), "utf8").match(/\.analysis\//g)?.length, 1);

  const repo2 = path.join(top, "web");
  mkdirSync(repo2);
  spawnSync("git", ["init", "-q", repo2]);
  pl("place", "beside");
  r = spawnSync(process.execPath, [cli, "init", "T-3", "z"], { cwd: repo2, env: { ...env, PWD: repo2 }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(top, ".analysis/T-3-z/lens/analysis.yaml"));
  assert.match(readFileSync(r.stdout.trim(), "utf8"), /^repos: \[web\]/m);          // above the repository: repos: written, or approvals never pass
  assert.doesNotMatch(readFileSync(path.join(repo, ".analysis/T-1-x/lens/analysis.yaml"), "utf8"), /^repos:/m);
});

test("gate: the first commit of a fresh repository can be approved; a linked worktree is not judged as the main one (G3, G1)", async () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-gate-"));
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
  g(base, "init", "-q", "-b", "main"); g(base, "config", "user.email", "t@example.com"); g(base, "config", "user.name", "t");
  const lensDir = path.join(base, ".analysis/T-9-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { title: f, summary: s, path: x.py }\n");
  writeFileSync(path.join(base, ".git/info/exclude"), ".analysis\n");
  writeFileSync(path.join(base, "x.py"), "x = 1\n");
  g(base, "add", "x.py");
  const appr = (cwd: string) => spawnSync(process.execPath, [cli, "approved", "commit", "--lens", lensDir], { cwd, env: { ...process.env, PWD: cwd }, encoding: "utf8" });
  // As the tab records it: HEAD unborn, the staging hashed.
  const tree = (await indexOf(base, []))[""];
  writeFileSync(path.join(lensDir, "approvals.jsonl"), JSON.stringify({ kind: "commit", at: "t", heads: { "": "unborn" }, commits: [], index: { "": tree }, indexKind: "ls-files-sha1" }) + "\n");
  let r = appr(base);
  assert.equal(r.status, 0, r.stdout);                               // G3: was "no repository found" forever

  g(base, "commit", "-qm", "first");
  const wt = path.join(path.dirname(base), path.basename(base) + "-wt");
  g(base, "worktree", "add", "-q", wt, "-b", "T-9-x");
  r = appr(wt);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /which this lens does not judge/);          // G1: the worktree is not the judged checkout
});

test("check: a git since/until that is not a commit is a problem", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-until-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "x = 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const sha = g("rev-parse", "HEAD").stdout.trim();
  mkdirSync(path.join(base, ".analysis/SHOP-6-t/lens"), { recursive: true });
  const lens = path.join(base, ".analysis/SHOP-6-t/lens/analysis.yaml");
  writeFileSync(lens, head.replace("title: t", `title: t\ngit: [{ since: ${sha}, until: ${sha} }]`) + "      - { title: a, summary: s }\n");
  assert.equal(run("check", lens).status, 0);
  writeFileSync(lens, head.replace("title: t", `title: t\ngit: [{ since: ${sha}, until: deadbeef }]`) + "      - { title: a, summary: s }\n");
  const r = run("check", lens);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /git until 'deadbeef': not a commit/);
});

test("a repository with no remote: nothing to push, nothing to wait for", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-local-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "x = 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const sha = g("rev-parse", "HEAD").stdout.trim();
  writeFileSync(path.join(base, "x.py"), "x = 2\n");
  g("add", "-A"); g("commit", "-qm", "task");
  const dir = path.join(base, ".analysis/SHOP-7-t");
  mkdirSync(path.join(dir, "lens"), { recursive: true });
  writeFileSync(path.join(dir, "lens/analysis.yaml"), head.replace("title: t", `task: SHOP-7\ntitle: t\ngit: [{ since: ${sha} }]`) + "      - { title: a, summary: s }\n");
  const inBase = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", dir], { cwd: base, encoding: "utf8" });
  const ok = inBase("approved", "push");
  assert.equal(ok.status, 5);                                          // local only: the same code as wait
  assert.match(ok.stdout, /nothing to push — no repository of this lens has a remote/);
  const w = inBase("wait", "--for", "push", "--timeout", "2s");
  assert.equal(w.status, 5);
  assert.match(w.stdout, /^LOCAL ONLY/);
  g("remote", "add", "origin", "https://example.com/x.git");
  assert.equal(inBase("wait", "--for", "push", "--timeout", "1s").status, 3);   // with a remote it waits as before
});

test("pr-draft: whys in another language → a reminder that the PR text is English", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-prlang-"));
  spawnSync("git", ["-C", base, "init", "-q", "-b", "main"]);
  for (const [t, lang] of [["SHOP-8-uk", "lang: uk\n"], ["SHOP-9-en", ""]] as const) {
    const dir = path.join(base, ".analysis", t);
    mkdirSync(path.join(dir, "lens"), { recursive: true });
    writeFileSync(path.join(dir, "lens/analysis.yaml"), head.replace("title: t", `title: t\n${lang}`.trimEnd()) + "      - { title: a, summary: s }\n");
    const r = spawnSync(process.execPath, [cli, "pr-draft", "--lens", dir], { cwd: base, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(/write this PR text in English/.test(r.stdout), lang !== "", t);
  }
});

test("status: where the task stands and the one next command (idea 40)", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-status-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const lensDir = path.join(base, ".analysis/T-6-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  const st = () => {
    const r = spawnSync(process.execPath, [cli, "status", "--json", "--lens", ".analysis/T-6-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const cliIn = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", ".analysis/T-6-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  // Staged and not described: precommit.
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py");
  assert.equal(st().next.run, "patchlens precommit");
  // Described, a why missing: write it.
  cliIn("precommit");
  assert.match(st().next.run, /^write the whys/);
  const preFile = path.join(lensDir, "precommit.yaml");
  writeFileSync(preFile, readFileSync(preFile, "utf8").replace(/^why: ""$/m, "why: Two.").replace(/^(\s+)why: ""$/m, "$1why: Returns two."));
  // Ready: ask him, and wait.
  const s3 = st();
  assert.equal(s3.commit.code, 1);
  assert.match(s3.next.run, /^patchlens wait --for commit/);
  // A comment from him comes first, whatever else waits.
  appendFileSync(path.join(lensDir, "inputs.jsonl"), JSON.stringify({ id: "c9", at: "t", phase: "precommit", target: "commit:staged", where: "the whole commit", text: "why two?", status: "open" }) + "\n");
  const s4 = st();
  assert.equal(s4.next.run, "patchlens inputs");
  assert.deepEqual(s4.comments_owed.map((x: { id: string }) => x.id), ["c9"]);
});

test("why and uses write precommit.yaml through the CLI, quoted right (idea 40)", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-why-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "m.py"), "def a():\n    return 1\n\ndef b():\n    return 2\n");
  g("add", "-A"); g("commit", "-qm", "base");
  const lensDir = path.join(base, ".analysis/T-7-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head + "      - { id: ta, title: a, summary: s, path: m.py, symbol: a }\n");
  writeFileSync(path.join(base, "m.py"), "def a():\n    return 10\n\ndef b():\n    return a() * 2\n");
  g("add", "m.py");
  const run7 = (...a: string[]) => spawnSync(process.execPath, [cli, ...a, "--lens", ".analysis/T-7-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(run7("precommit").status, 0);
  // The why that broke an agent's hand-written file: a ': ' inside it.
  const w = run7("why", "m.py#a", "Tests — unique (a, b): after the fan-out", "--tile", "ta");
  assert.equal(w.status, 0, w.stderr);
  const dashed = spawnSync(process.execPath, [cli, "why", "--lens", ".analysis/T-7-x", "m.py#b", "--", "--twice: doubles a"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(dashed.status, 0, dashed.stderr);                            // after "--", a why may start with "--"
  assert.match(readFileSync(path.join(lensDir, "precommit.yaml"), "utf8"), /why: "--twice: doubles a"/);
  // A value flag before the bare "--" takes the word after it (fifth audit, F1).
  const c1 = spawnSync(process.execPath, [cli, "why", "--lens", ".analysis/T-7-x", "--commit", "--", "--json is new"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  assert.equal(c1.status, 0, c1.stderr);
  assert.match(readFileSync(path.join(lensDir, "precommit.yaml"), "utf8"), /^why: --json is new$/m);
  assert.equal(run7("why", "m.py#b", "Doubles a").status, 0);
  assert.equal(run7("why", "--commit", "Bigger numbers: ten").status, 0);
  assert.equal(run7("uses", "m.py#b", "a", "--label", "calls").status, 0);
  const bad = run7("why", "m.py#zzz", "x");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /no staged change 'm.py#zzz'.*\n.*m.py#a, m.py#b/);
  // It parses, and a rerun keeps everything.
  assert.equal(run7("precommit").status, 0);
  const note = parseNote(readFileSync(path.join(lensDir, "precommit.yaml"), "utf8")).note!;
  assert.equal(note.why, "Bigger numbers: ten");
  assert.deepEqual(note.changes.map((c) => [c.symbol, c.why, c.tile ?? null]), [["a", "Tests — unique (a, b): after the fan-out", "ta"], ["b", "Doubles a", null]]);
  assert.deepEqual(note.changes[1].uses, [{ to: "a", label: "calls" }]);
});

test("status after a push without -u, and the PR text before the push (fifth audit, F2, F3)", () => {
  const remote = mkdtempSync(path.join(tmpdir(), "patchlens-remote-"));
  spawnSync("git", ["init", "-q", "--bare", remote]);
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-f2-"));
  const g = (...a: string[]) => spawnSync("git", ["-C", base, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.com"); g("config", "user.name", "t");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 1\n");
  g("add", "-A"); g("commit", "-qm", "base");
  g("remote", "add", "origin", remote); g("push", "-q", "origin", "main");
  g("checkout", "-q", "-b", "SHOP-8-work");
  const lensDir = path.join(base, ".analysis/T-8-x/lens");
  mkdirSync(lensDir, { recursive: true });
  writeFileSync(path.join(lensDir, "analysis.yaml"), head.replace("title: t", "task: SHOP-8\ntitle: t") + "      - { title: f, summary: s, path: x.py, symbol: f }\n");
  writeFileSync(path.join(base, "x.py"), "def f():\n    return 2\n");
  g("add", "x.py"); g("commit", "-qm", "Two");
  const st = () => JSON.parse(spawnSync(process.execPath, [cli, "status", "--json", "--lens", ".analysis/T-8-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" }).stdout);
  spawnSync(process.execPath, [cli, "note-commit", "--lens", ".analysis/T-8-x"], { cwd: base, env: { ...process.env, PWD: base }, encoding: "utf8" });
  const note = readdirSync(path.join(lensDir, "commits"))[0];
  writeFileSync(path.join(lensDir, "commits", note), readFileSync(path.join(lensDir, "commits", note), "utf8").replace(/why: ""/g, "why: Two."));
  // A task branch, unpushed, no PR text: write it first (F3).
  assert.equal(st().next.run, "patchlens pr-draft");
  writeFileSync(path.join(lensDir, "pr.md"), "# SHOP-8: two\n\nBody.\n");
  assert.match(st().next.run, /^patchlens wait --for push/);
  // Pushed without -u: nothing is left to push (F2).
  g("push", "-q", "origin", "HEAD");
  assert.deepEqual(st().repos[0].unpushed, []);
});

test("check passes with the tab's layout.json and the agent's pr.json beside the lens (docs audit)", () => {
  const dir = layout(head + "      - { title: a, summary: s, path: repo/x.py, symbol: Loader }\n");
  writeFileSync(path.join(dir, "layout.json"), JSON.stringify({ lineage: { m: { x: 1, y: 2 } } }));
  writeFileSync(path.join(dir, "pr.json"), JSON.stringify({ url: "https://example.com/pull/1" }));
  const r = run("check", dir);
  assert.equal(r.status, 0, r.stdout);
  assert.doesNotMatch(r.stdout, /layout\.json|pr\.json/);
});

test("a task key in any case finds its folder; until alone passes the schema (docs audit)", () => {
  const base = mkdtempSync(path.join(tmpdir(), "patchlens-case-"));
  mkdirSync(path.join(base, ".analysis/shop-21-lower/lens"), { recursive: true });
  writeFileSync(path.join(base, ".analysis/shop-21-lower/lens/analysis.yaml"), head.replace("title: t", "task: SHOP-21\ntitle: t\ngit: [{ until: abc1234 }]") + "      - { title: a, summary: s }\n");
  assert.equal(run("where", "SHOP-21", "--root", path.join(base, ".analysis")).stdout.trim(), path.join(base, ".analysis/shop-21-lower/lens"));
  const c = run("check", path.join(base, ".analysis/shop-21-lower"));
  assert.doesNotMatch(c.stdout, /must have required property 'since'|schema/i);
});
