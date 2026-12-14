# What `patchlens check` says, and what to do

- `symbol not found; did you mean X?` — usually a wrong parent or a typo; take
  the suggestion if it is the same code.
- `no parser for this file type — use range` — give `range: "12-40"`.
- `file not found`, or `outside … — paths start at the folder holding
  .analysis` — the path is relative to the wrong folder.
- `link to 'x', which is not a tile` — give the target an `id`.
- `dbt 'x': no model, seed or macro with that name` — `dbt:` takes a file
  name; a macro goes by `path:` + `symbol:` (`dbt.md`).
- `dbt 'x' is the name of N models` — warning: write `path:` with the one you
  mean, on every tile of that model (`dbt.md`).
- Schema errors name the field: a misspelt key is an "additional property";
  "should be a list / text — quote it" is a YAML slip (`symbol: 1.10`).
- Commit notes: `tile 'x' is not in the lens` — the note links a tile id the
  lens lacks; `N whys missing` — write them. `no lens for this` from
  `note-commit` / `commits` — pass `--lens <task folder>`.
- `patchlens approved commit|push|pr`: `not approved` — ask him to approve in
  the lens; `stale: …` — what is staged, the HEAD, or the PR text changed after
  his approval; he must look again. Never commit, push or open the PR on either.
