# What `patchlens check` says, and what to do

- `symbol not found; did you mean X?` — usually a wrong parent or a typo; take
  the suggestion if it is the same code.
- `no parser for this file type — use range` — give `range: "12-40"`.
- `file not found`, or `outside … — paths start at the folder holding
  .analysis` — the path is relative to the wrong folder.
- `file not found` on a `status: proposed` tile, and the file does not exist
  yet — it is a new file: drop `path` (the tile becomes a note), put the
  intended path in the title and the code in `change.new` (`format.md`).
- `link to 'x', which is not a tile` — give the target an `id`.
- `dbt 'x': no model, seed or macro with that name` — `dbt:` takes a file
  name; a macro goes by `path:` + `symbol:` (`dbt.md`).
- `dbt 'x' is the name of N models` — warning: write `path:` with the one you
  mean, on every tile of that model (`dbt.md`).
- Schema errors name the field: a misspelt key is an "additional property";
  "should be a list / text — quote it" is a YAML slip (`symbol: 1.10`).
- Commit notes: `tile 'x' is not in the lens` — the note links a tile id the
  lens lacks; `N whys missing` — write them.
- `no lens for this` (any task command: `precommit`, `note-commit`, `commits`,
  `approved`, `wait`, `inputs`, `pr-draft`) — pass `--lens <task folder>`, or
  `--root` when the nearest `.analysis` is not the one.
- `no git repository found` — the base is not a repository and `repos:` names
  none: list the task's repositories (`format.md`). On a read-only lens it is
  only a note.
- `patchlens approved commit|push|pr`: `not approved` — ask him to approve in
  the lens; `stale: …` — what is staged, the HEAD, or the PR text changed after
  his approval; he must look again. `recorded by an older PatchLens` — his tab
  ran an older build: ask him to reload the window and approve again. A
  `note: approved in a tab running PatchLens <build>` under a ✓ or ✗ means his
  window and the CLI are different builds (`patchlens --version`): if the
  check and his tab disagree, ask him to reload the window and approve again. `the
  approval carries no PR text` / `there is no pr.md now` — the PR approval is
  for a text; write `pr.md` and ask again. Never commit, push or open the PR
  on any of these.
- `precommit.yaml: not YAML …` / `… does not read cleanly, so it was left as it is` —
  a why you wrote breaks the YAML, most often an unquoted `: ` or ` #` inside
  it (`why: unique (a, b): after …`). Quote it: `why: "…"`. Until it parses
  the tab shows "Pre-commit · precommit.yaml broken" with nothing to approve,
  and `precommit` and `note-commit` refuse to touch the file, so your whys stay.
  The same refusal when it parses but would not read back whole: `changes`
  written as a mapping (it is a list of `{path, symbol, why}`), or an entry
  with `file:` instead of `path:` — the message names which.
