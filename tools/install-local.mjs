#!/usr/bin/env node
// `npm run install-local`: build the extension and the CLI from one tree,
// install the extension into VS Code, and check that both carry the same
// build id. An approval records the build of the tab that gave it; a CLI on
// another build makes the two disagree.
//
// The CLI is dist/patchlens.js (linked into PATH at install), so packaging
// rebuilds it too. Then reload the VS Code window.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const vsix = `${pkg.name}-${pkg.version}.vsix`;
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });

run("npm", ["run", "package"]);
run("code", ["--install-extension", vsix, "--force"]);

const build = (file) => JSON.parse(readFileSync(file, "utf8")).build;
const cli = build("dist/build.json");
const extDir = process.env.VSCODE_EXTENSIONS ?? path.join(homedir(), ".vscode", "extensions");
const installedFile = path.join(extDir, `${pkg.publisher}.${pkg.name}-${pkg.version}`, "dist", "build.json");
let installed;
try { installed = build(installedFile); } catch { installed = undefined; }

if (installed !== cli) {
  console.error(`\n✗ build mismatch: CLI ${cli}, installed extension ${installed ?? `(not found at ${installedFile})`}`);
  process.exit(1);
}
console.log(`\n✓ CLI and extension on one build: ${cli}`);
console.log("  now run Developer: Reload Window in VS Code");
