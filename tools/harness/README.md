# Harness: the lens tab without VS Code

The real `dist/panel.js` and `media/panel.css` in a plain page, with the
extension host replaced by canned answers built from a real lens and the real
files around it. For screenshots and quick checks in headless Chromium.

`npm run build` rebuilds `dist/`, and with it the `patchlens` command an agent
runs: afterwards run `npm run install-local` again, so the command and the
installed extension are one build.

```bash
npm run build
npx esbuild tools/harness/mkdata.ts --bundle --platform=node --outfile=tools/harness/out/mkdata.js
node tools/harness/out/mkdata.js <path to lens/analysis.yaml> tools/harness/out/data.js
cp tools/harness/index.html dist/panel.js media/panel.css tools/harness/out/
# snap Chromium cannot read hidden or /tmp folders: copy out/ under ~ first if needed
chromium --headless --window-size=1500,1000 --virtual-time-budget=3000 --screenshot=shot.png file://$PWD/tools/harness/out/index.html
```

Markdown is not rendered here (the host does that), and the diff is a placeholder.
