// The language of a lens's prose (extract, captions, whys). One store for
// everyone: `git config --global patchlens.lang`, which `patchlens init`
// reads outside VS Code too. The VS Code setting and the side panel only
// write it, so the editor and the agents never disagree (idea 37).

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A language code: `uk`, `de`, `pt-BR`. Empty means English, the default. */
export function validLang(v: string): boolean {
  return v === "" || /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(v);
}

/** The standing choice; "" when none is set (English). undefined when git
 *  could not be asked at all — never mistaken for "none", which would clear
 *  his setting at startup (fourth audit, D3). */
export async function readLangOrUnknown(): Promise<string | undefined> {
  try { return (await run("git", ["config", "--global", "--get", "patchlens.lang"])).stdout.trim(); } catch (e) {
    // `git config --get` exits 1, silently, when the key is not set.
    const err = e as { code?: number; stderr?: string };
    return err.code === 1 && !String(err.stderr ?? "").trim() ? "" : undefined;
  }
}

export async function readLang(): Promise<string> {
  return (await readLangOrUnknown()) ?? "";
}

/** Writes the user's standing choice; "" removes it (English). */
export async function writeLang(v: string): Promise<void> {
  const lang = v.trim();
  if (!validLang(lang)) throw new Error(`'${lang}' is not a language code (uk, de, pt-BR)`);
  if (lang) await run("git", ["config", "--global", "patchlens.lang", lang]);
  else await run("git", ["config", "--global", "--unset", "patchlens.lang"]).catch(() => undefined);   // already unset is fine
}

/** The choices offered in the side panel; any other code via "Other…". */
export const LANGS: { code: string; name: string }[] = [
  { code: "", name: "English (default)" },
  { code: "uk", name: "Українська" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
  { code: "es", name: "Español" },
  { code: "pl", name: "Polski" },
  { code: "pt", name: "Português" },
  { code: "it", name: "Italiano" },
];
