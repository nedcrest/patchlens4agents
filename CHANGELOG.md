# Changelog

## 0.1.0 — 2026-12-14

The first release: everything PatchLens does today.

### The lens of a task
- An agent's analysis of one task as a VS Code tab: the extract, groups of
  tiles in explanation order, each tile a piece of code with a sentence on why
  it matters to the task.
- The code behind each tile, found by VS Code's language server or by
  PatchLens itself — Python, SQL / Jinja / dbt, Kotlin (DSL blocks too) and other
  brace languages, Rust, YAML, TOML, HTML templates, Markdown; **Open in
  editor** scrolls to it and highlights it.
- A project tree with every file and symbol the task touches marked in its
  group's colour; a draggable edge, filters, folding.
- dbt: a lineage graph of the models on the lens, from their `ref()`s and the
  agent's links; a warning when a model name exists twice.

### Commits, comments, approvals
- Per commit, the changes per function / class / CTE, each with the agent's
  reason; laid out by file, or by what uses what, with arrows; the diff of one
  change in a drawer.
- Comments to the agent on proposed and staged changes; the agent's answers
  under them; answered ones fold into history after the next commit.
- The timeline Analysis › commits › Pre-commit › Before push › PR, and
  **Approve** for each: an approval holds for exactly the staging, the commits
  or the PR text you saw, in every repository of the task.
- A notice and **Reload Window** when a newer build is installed than the
  window runs; approvals wait until it reloads.

### For agents
- The `patchlens` CLI: `init`, `check`, `precommit`, `note-commit`, `commits`,
  `inputs`, `pr-draft`, `approved`, `wait`, `place`, `hooks`.
- The `lens` skill (`skill/lens/`): how to draw a lens, how to name a symbol in
  each language, dbt, and the approval loop an agent must follow.
- Where new lenses go, chosen once: in each repository (hidden from git) or one
  folder above.
