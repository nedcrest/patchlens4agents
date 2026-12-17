# Lens format — every field

The schema is `schema/lens.schema.json` in the PatchLens repository; `patchlens
check` validates against it. YAML and JSON are both read; write YAML.

## Lens (top level)

| field | required | what |
|---|---|---|
| `version` | yes | `1` |
| `title` | yes | The task in a few words. |
| `groups` | yes | At least one group. |
| `task` | | Ticket id (`SHOP-1234`) or `<repo>-PR-<N>`. |
| `created` | | ISO date. |
| `agent` | | Who wrote it: `"Claude Code (opus-5.5)"`. |
| `lang` | | Language of the explanatory prose: `uk`, `de`… Default English. See "Language" below. |
| `repos` | when several | The task's repository folders under the base: `[billing, reports]`. Needed when `.analysis` sits above several repositories (the base is not one itself): without it no repository is found and no approval can pass. |
| `extract` | | Markdown, 3–8 lines: task, finding, plan. |
| `git` | | `[{ repo: "", since: <sha>, until: <sha> }]` — where the task's commits start (exclusive) per repository, when the branch name does not say (work on a default branch), and, once the task is closed, where they end (`until`, inclusive). `repo` is the folder under the base; omit for the base itself. `check` says when either is not a commit. |

### Language

`check` resolves identifiers only, so the prose may be in the user's language;
the identifiers may not.

- **Always English:** `path`, `symbol`, `dbt`, `range`, `id`, `links[].to`;
  `change.old` / `change.new` (code); a title that is a code name
  (`stg_orders`, `Loader.login`); every technical term inside prose
  (`incremental`, share layer, fan-out, model and column names).
- **In `lang`** (default English): `extract`, group titles and summaries, tile
  captions, `change.why`, the whys of `precommit.yaml` and of commit notes
  (`lens/commits/`) — only the connective words around the terms. They stay in
  `.analysis`; nothing writes them into git.
- The user must recognise a term when a colleague says it, so name it; never
  replace it with a paraphrase.
- What leaves the lens stays English: the commit message, `pr.md` and
  CONTEXT.md — other people read them. `pr-draft` builds `pr.md` from the
  whys, so with a `lang` the draft starts in that language: write the PR text
  in English before asking for its approval; he approves that exact text.
- Where `lang` comes from: `patchlens init --lang <code>`, else `git config
  patchlens.lang` (`--global` for every repository), else none (English).

## Group (a dropdown)

| field | required | what |
|---|---|---|
| `title` | yes | `"1 · Build — from sources to an index"`: number, name, the why. |
| `summary` | | One sentence. |
| `open` | | Open on first view. Default: top-level open, nested closed. |
| `groups` | | Nested groups. |
| `tiles` | | Tiles. |
| `id` | | For reference; rarely needed. |

Each top-level group gets its own colour; everything inside inherits it.

## Tile (a panel)

| field | required | what |
|---|---|---|
| `title` | yes | Usually the symbol or file name. |
| `summary` | yes | The caption: 1–2 sentences, ≤ 35 words, why it matters. Markdown inline. |
| `details` | | Markdown, shown when the tile opens: traps, numbers, the longer story. |
| `path` | | File from the folder that holds `.analysis`. |
| `symbol` | | Dotted name inside the file — see `symbols.md`. |
| `range` | | `"12-40"` or `{start: 12, end: 40}`, 1-based; only when no symbol fits. |
| *(neither)* | | `path` with no `symbol` and no `range` is the whole file — fine for a small file or a page template. |
| `dbt` | | A dbt model / seed / snapshot by its file name, instead of `path` (a macro goes by `path` + `symbol`; see `dbt.md`). Models (`dbt:`, or a `path` under `models/`) form the dbt lineage graph in the tab: `ref()` between models on the lens, plus links between their tiles. |
| `status` | | `context` (default), `proposed`, `changed`. |
| `change` | | For `proposed`: `old` (omit for new code), `new`, `why`. |
| `links` | | `[id]` or `[{to: id, label: feeds}]` — other tiles this leads to. |
| `tags` | | Short labels: `the assumption`, `duplicate`, `entry point`. |
| `tiles` | | Children: methods of a class, CTEs of a model, or the helpers a function calls. |
| `id` | | Needed only when a link points here. Default: `path#symbol`. |

A tile without `path` / `dbt` is a note (no code), e.g. a proposed new file:
put the new code in `change.new` and the intended path in the title.

## Commit note — `lens/commits/<short sha>.yaml`

Written by `patchlens note-commit`; you fill in the whys. A rerun keeps them,
matched by `path` + `symbol` (`path#symbol` and a path from the lens base work
too). A why that fits no change any more moves to `unmatched:` with a warning —
move it onto its change or delete it; it is never dropped.

| field | filled by | what |
|---|---|---|
| `commit`, `repo`, `subject` | git | Which commit; `repo` is its folder under the base ("" = the base). |
| `why` | git, then you | Starts as the first paragraph of the commit message; correct it. The reason the whole commit shares. |
| `changes[]` | git | One per changed function / class / CTE (`symbol`), or per file (`path` only) for changes outside any symbol: `kind` (added / changed / removed), `added`, `removed` lines. |
| `changes[].why` | you | One sentence: what *this* change is for. Leave the shared reason to the commit's `why`. |
| `changes[].tile` | you | The analysis tile this change carries out (that tile needs an `id`). |
| `changes[].uses` | you | Other changes *of the same commit, pre-commit or push* this one calls, reads or imports: `[load_prices, {to: "schema.sql", label: reads}]` — a symbol, a path, or `path#symbol`; `label` defaults to "uses". The tab's logical layout puts what is used on the left and draws an arrow to it. Only real calls/reads you saw — not "related". `precommit` / `note-commit` name any that match no change. |

## The other files in `lens/`

| file | written by | what |
|---|---|---|
| `precommit.yaml` | `patchlens precommit`, then you | What is staged, per symbol, with your whys — same shape as a commit note; `note-commit` carries it into the note and removes it. |
| `inputs.jsonl` | the tab (his comments), `patchlens inputs` (your answers) | Append-only: `{id, at, phase: plan/precommit/pr, target, where, text, quote?, status: open/seen/done, doneAt?, resolved?}`; a later line with the same id updates it — `add: {by: you/agent, text, at}` adds a message to the conversation (an old `reply` reads as the agent's). `patchlens inputs --all` shows settled ones too. |
| `layout.json` | the tab (his drags, Spread out, Reset); you may add | `{<diagram key>: {<card id>: {x, y}}}` — each card's offset in pixels from its automatic place. Diagram keys: `flow:<full commit sha>`, `flow:staged`, `flow:prepush`, `lineage`. Card ids: `chg:<short sha or staged>:<path>#<symbol>` in the logical layouts, the dbt model name in `lineage`. Keep his entries; after a change, read it back: valid JSON, numbers only. A wrong entry is ignored by the tab, never an error. |
| `pr.json` | `patchlens pr-opened <url>` | `{url, number?, branch?, at}` — the PR you opened, so the tab shows it open. |
| `approvals.jsonl` | the tab only (his Approve and Reject) | `{kind: commit/push/pr, at, heads: {repo: sha}, commits, index?, indexKind?, pre?, text?, build?, rejected?: {reason}}` — what the drawing he approved (or rejected) from showed: the HEADs; for `commit` the staging (`index`, a hash of `git ls-files -s`) and the whys (`pre`, a hash of precommit.yaml); for `pr` the pr.md text; `build`, the tab's PatchLens build. `patchlens approved` judges the latest line of a stage against now: any difference is stale (exit 7); a line with `rejected` is his no (exit 6) until a later approval; no repository found is never ok. Never write it yourself. |
| `pr.md` | `patchlens pr-draft`, then you | The PR text he approves; first line is the title. |
