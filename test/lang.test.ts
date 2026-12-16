import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readLang, readLangOrUnknown, validLang, writeLang } from "../src/lang";

test("lang codes: short codes and regions; empty is English; junk is refused", () => {
  for (const ok of ["", "uk", "de", "pt-BR", "zh-Hant"]) assert.equal(validLang(ok), true, ok);
  for (const bad of ["Ukrainian", "u", "uk_UA", "uk; rm -rf", "-uk"]) assert.equal(validLang(bad), false, bad);
});

test("lang: written to and read from git config --global; empty removes it", async () => {
  // A throwaway global config: never the user's own.
  const prev = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = path.join(mkdtempSync(path.join(tmpdir(), "patchlens-lang-")), "gitconfig");
  try {
    assert.equal(await readLang(), "");
    await writeLang("uk");
    assert.equal(await readLang(), "uk");
    await writeLang("");
    assert.equal(await readLang(), "");
    await writeLang("");                                            // already unset: fine
    await assert.rejects(writeLang("Ukrainian"), /not a language code/);
  } finally {
    if (prev === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = prev;
  }
});

test("lang: git that cannot be asked is unknown, not English (fourth audit, D3)", async () => {
  const prev = process.env.PATH;
  process.env.PATH = "";                                            // no git to run
  try {
    assert.equal(await readLangOrUnknown(), undefined);
  } finally { process.env.PATH = prev; }
});
