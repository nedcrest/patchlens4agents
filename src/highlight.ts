// Code to coloured HTML, in VS Code's own default colours (Dark+ / Light+),
// so a segment in a tile looks like the same code in the editor.
//
// Shiki with its JavaScript regex engine: no WebAssembly to load, and only the
// grammars we need are bundled.

import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

const LANGS: Record<string, string> = {
  python: "python", sql: "sql", "jinja-sql": "sql", kotlin: "kotlin", yaml: "yaml",
  json: "json", jsonc: "json", toml: "toml", typescript: "typescript",
  javascript: "javascript", markdown: "markdown", shellscript: "shellscript",
};

let ready: Promise<HighlighterCore> | undefined;

function highlighter(): Promise<HighlighterCore> {
  ready ??= createHighlighterCore({
    themes: [import("@shikijs/themes/dark-plus"), import("@shikijs/themes/light-plus")],
    langs: [
      import("@shikijs/langs/python"), import("@shikijs/langs/sql"), import("@shikijs/langs/kotlin"),
      import("@shikijs/langs/yaml"), import("@shikijs/langs/json"), import("@shikijs/langs/toml"),
      import("@shikijs/langs/typescript"), import("@shikijs/langs/javascript"),
      import("@shikijs/langs/markdown"), import("@shikijs/langs/shellscript"),
    ],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  return ready;
}

/** `firstLine` is 1-based: the editor's number of the first line shown. */
export async function highlight(code: string, languageId: string, dark: boolean, firstLine: number): Promise<string> {
  const h = await highlighter();
  return h.codeToHtml(code, {
    lang: LANGS[languageId] ?? "text",
    theme: dark ? "dark-plus" : "light-plus",
    transformers: [{
      pre(node) { delete node.properties.style; },   // the tab's own background, not the theme's
      line(node, n) { node.properties["data-n"] = String(firstLine + n - 1); },
    }],
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
