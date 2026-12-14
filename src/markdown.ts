// The one markdown renderer for lens text, notes and pr.md. No raw HTML.
// Links: web and mail only — a `vscode://` link (its text can look like a file
// path) would start another extension's handler on click (third audit, S2).
// No vscode import: tests use it.

import MarkdownIt from "markdown-it";

export const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
md.validateLink = (url: string) => /^(https?:|mailto:)/i.test(url.trim());
