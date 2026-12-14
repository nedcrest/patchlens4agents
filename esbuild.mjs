// Two bundles: the extension (Node, CommonJS, vscode external) and the webview
// script (browser, IIFE). Tests are bundled one file each into dist-test/ so
// `node --test` can run them without a TypeScript loader.
import * as esbuild from "esbuild";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const watch = process.argv.includes("--watch");
const tests = process.argv.includes("--tests");

// The build's identity: a hash of the source, so the same source always gives
// the same id. The running extension compares it with the build installed on
// disk (a newer one waits for a window reload), and an approval records it.
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|css|json)$/.test(e.name) ? [join(dir, e.name)] : []);
const hash = createHash("sha1");
// The schema and this script shape the build too (third audit): a change there is a new build.
for (const f of [...files("src"), ...files("media"), ...files("schema"), "package.json", "esbuild.mjs"].sort()) hash.update(f).update(readFileSync(f));
const BUILD = hash.digest("hex").slice(0, 10);
const define = { __PATCHLENS_BUILD__: JSON.stringify(BUILD) };

const targets = tests
  ? [{
      entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f}`),
      outdir: "dist-test", platform: "node", format: "cjs", bundle: true, external: ["vscode", "esbuild"],
    }]
  : [
      { entryPoints: ["src/extension.ts"], outfile: "dist/extension.js", platform: "node", format: "cjs", bundle: true, external: ["vscode"] },
      { entryPoints: ["media/panel.ts"], outfile: "dist/panel.js", platform: "browser", format: "iife", bundle: true },
      // The CLI shares the resolver with the extension; no vscode in it.
      { entryPoints: ["src/cli.ts"], outfile: "dist/patchlens.js", platform: "node", format: "cjs", bundle: true,
        banner: { js: "#!/usr/bin/env node" } },
    ];

for (const t of targets) {
  const opts = { ...t, define, target: "es2022", sourcemap: true, logLevel: "info" };
  if (watch) await (await esbuild.context(opts)).watch();
  else await esbuild.build(opts);
}
if (!tests) {
  mkdirSync("dist", { recursive: true });
  // The CLI is run by name (~/.local/bin/patchlens → dist/patchlens.js): executable after every build.
  if (!watch) chmodSync("dist/patchlens.js", 0o755);
  writeFileSync("dist/build.json", JSON.stringify({ build: BUILD }) + "\n");
}
