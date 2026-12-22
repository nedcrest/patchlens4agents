import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { binOnPath, cliFile, installCli, installSkill, onPath, refreshInstalled, schemaRef, skillDir, type SetupPaths } from "../src/setup";

/** A fake installed extension: dist/patchlens.js that prints its args, and a skill. */
function fakeExt(root: string, name: string): string {
  const ext = path.join(root, name);
  mkdirSync(path.join(ext, "dist"), { recursive: true });
  writeFileSync(path.join(ext, "dist", "patchlens.js"), `console.log(${JSON.stringify(name)}, process.argv.slice(2).join(" "));\n`);
  mkdirSync(path.join(ext, "skill", "lens", "references"), { recursive: true });
  writeFileSync(path.join(ext, "skill", "lens", "SKILL.md"), `# Lens from ${name}\n`);
  writeFileSync(path.join(ext, "skill", "lens", "references", "format.md"), "format\n");
  return ext;
}

test("install: a patchlens script that runs the extension's CLI, and the skill copied (IDEAS 10)", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(path.join(tmpdir(), "patchlens-setup-"));
  const home = path.join(root, "home");
  const p: SetupPaths = { ext: fakeExt(root, "ext-0.3.0"), home, platform: process.platform };
  assert.equal(installCli(p), "installed");
  assert.equal(installSkill(p, "0.3.0"), "installed");
  assert.equal(execFileSync(cliFile(p), ["a b", "c"], { encoding: "utf8" }), "ext-0.3.0 a b c\n");
  assert.match(readFileSync(path.join(skillDir(p), "SKILL.md"), "utf8"), /ext-0\.3\.0/);
  assert.ok(existsSync(path.join(skillDir(p), "references", "format.md")));
  // Again: nothing to do.
  assert.equal(installCli(p), "same");
  assert.equal(installSkill(p, "0.3.0"), "same");

  // An update moves the extension: the refresh points both at the new folder.
  const next: SetupPaths = { ...p, ext: fakeExt(root, "ext-0.3.1") };
  assert.deepEqual(refreshInstalled(next, "0.3.1"), { cli: "updated", skill: "updated" });
  assert.equal(execFileSync(cliFile(p), [], { encoding: "utf8" }), "ext-0.3.1 \n");
  assert.match(readFileSync(path.join(skillDir(p), "SKILL.md"), "utf8"), /ext-0\.3\.1/);

  assert.equal(onPath(path.join(home, ".local", "bin"), process.platform), cliFile(p));
  assert.ok(binOnPath(p, `/usr/bin${path.delimiter}${path.join(home, ".local", "bin")}/`));
  assert.ok(!binOnPath(p, "/usr/bin"));
});

test("install: his own patchlens and skill (links into a checkout) are never replaced", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(path.join(tmpdir(), "patchlens-setup-"));
  const home = path.join(root, "home");
  const p: SetupPaths = { ext: fakeExt(root, "ext"), home, platform: process.platform };
  const checkout = fakeExt(root, "checkout");
  mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
  mkdirSync(path.join(home, ".claude", "skills"), { recursive: true });
  symlinkSync(path.join(checkout, "dist", "patchlens.js"), cliFile(p));
  symlinkSync(path.join(checkout, "skill", "lens"), skillDir(p));
  assert.equal(installCli(p), "theirs");
  assert.equal(installSkill(p, "0.3.0"), "theirs");
  assert.deepEqual(refreshInstalled(p, "0.3.0"), {});
  assert.equal(readFileSync(path.join(skillDir(p), "SKILL.md"), "utf8"), "# Lens from checkout\n");
  // A plain file or folder of someone else's: the same.
  const q: SetupPaths = { ...p, home: path.join(root, "home2") };
  mkdirSync(path.dirname(cliFile(q)), { recursive: true });
  writeFileSync(cliFile(q), "#!/bin/sh\necho mine\n");
  mkdirSync(skillDir(q), { recursive: true });
  writeFileSync(path.join(skillDir(q), "SKILL.md"), "mine\n");
  assert.equal(installCli(q), "theirs");
  assert.equal(installSkill(q, "0.3.0"), "theirs");
  assert.equal(readFileSync(cliFile(q), "utf8"), "#!/bin/sh\necho mine\n");
});

test("install: a path with a quote in it still runs", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(path.join(tmpdir(), "patchlens-setup-"));
  const p: SetupPaths = { ext: fakeExt(root, "it's ext"), home: path.join(root, "home"), platform: process.platform };
  installCli(p);
  assert.equal(execFileSync(cliFile(p), ["x"], { encoding: "utf8" }), "it's ext x\n");
});

test("a new lens's schema line: the checkout's file, or the published one from an installed extension", () => {
  assert.equal(schemaRef("/home/u/patchlens4agents/dist"), path.resolve("/home/u/patchlens4agents/schema/lens.schema.json"));
  assert.match(schemaRef("/home/u/.vscode/extensions/nedcrest.patchlens4agents-0.3.0/dist"), /^https:\/\/raw\.githubusercontent\.com\/nedcrest\/patchlens4agents\/main\/schema\/lens\.schema\.json$/);
  assert.match(schemaRef("/tmp/x/ext/nedcrest.patchlens4agents-0.2.2/dist"), /^https:/);
  assert.match(schemaRef("C:\\Users\\u\\.cursor\\extensions\\nedcrest.patchlens4agents-0.3.0-universal\\dist"), /^https:/);
});
