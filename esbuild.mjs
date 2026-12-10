// Two bundles: the extension (Node, CommonJS, vscode external) and the webview
// script (browser, IIFE). Tests are bundled one file each into dist-test/ so
// `node --test` can run them without a TypeScript loader.
import * as esbuild from "esbuild";
import { readdirSync } from "node:fs";

const watch = process.argv.includes("--watch");
const tests = process.argv.includes("--tests");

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
  const opts = { ...t, target: "es2022", sourcemap: true, logLevel: "info" };
  if (watch) await (await esbuild.context(opts)).watch();
  else await esbuild.build(opts);
}
