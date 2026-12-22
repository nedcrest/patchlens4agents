# Changelog

## 0.3.0 — 2026-12-22

- The extension brings the agent's half with it: **PatchLens: Install the
  patchlens Command and the Skill** (offered once on first run) puts a
  `patchlens` script in `~/.local/bin` that runs the installed extension's
  CLI, and copies the skill to `~/.claude/skills/lens`. Both follow every
  update, so the CLI is always the extension's build. A `patchlens` or a
  skill that is not this install's own (a link into a checkout) is left
  alone.
- A lens made by the installed CLI points its schema line at the published
  schema, not at an extension folder the next update removes.
- "Open in editor" on a file-level change (an import, a top-level line)
  opens on its lines, highlighted.

## 0.2.2 — 2026-12-17

- `lens/layout.json` and `lens/pr.json` are no longer taken for lenses:
  `patchlens check` failed after the first drag of a card or after
  `pr-opened`, and the side panel listed them as broken lenses.
- A rejected push is reworked by a new commit: `wait` and `status` no longer
  tell the agent to rewrite the PR text, which left every wait "rejected".
- A task key in any case finds its folder and commits; a `git:` entry with
  only `until` passes the schema.
- The skill, the guide and the CLI's help agree with what the code does (a
  docs audit): every first word of `wait`, every reason `approved` gives,
  how commands find a lens, the side panel's settings, installing with
  Insiders or VSCodium.


## 0.2.1 — 2026-12-17

### Diagrams keep your layout
- Drag the cards of any diagram — the logical layout of a commit, the
  pre-commit and before push, the dbt lineage; the arrows follow, and the
  layout stays after reopening the lens or restarting VS Code (it is kept
  beside the lens, in `lens/layout.json`).
- **Spread out** arranges the cards so the arrows cross less and run clear
  of other cards; **Reset layout** goes back to the automatic one. Both are
  on every diagram that has arrows.
- Arrows leave and enter by the sides that face each other — right to left,
  or top to bottom for stacked cards — so moved cards never tie them in loops.

### Fixes
- Two lenses over one repository no longer show the same pull request: a PR
  is looked up only on the task's own branch, or from the lens's own record.
- A task key is read from any segment of a branch name, in any case
  (`name/shop-12/x`), so the lens is found from such branches without
  `--lens`.
- `patchlens status` names a merged or closed PR instead of calling it stale.

## 0.2.0 — 2026-12-16

Talk to the agent in the lens, say no with a reason, and an agent CLI that
says what to do next.

### Conversations and Reject
- A comment is a conversation: the agent answers under it, you **Reply** until
  it is settled, then **Resolve** — only your Resolve closes it. A reply wakes
  an agent waiting for your approval.
- Comment on the **whole commit**, right under the pre-commit's description.
- Comment on the **PR text**, or select a few words in it and press **Add
  comment** at the end of the selection; the comment keeps the quote.
- **Reject commit…** / **Reject PR…** with a reason: the agent is woken, does
  not act, reworks and asks again; your no holds until you approve.
- An **open pull request** is a state of its own: a teal card, PR #N · open
  (draft, merged, closed), with its link — no longer "approval outdated".

### The gate
- The reasons in `precommit.yaml` are part of what you approve: changed after
  your approval, it is stale.
- After a commit, the next pre-commit simply waits — your approval went into
  that commit, nothing is "outdated".
- A hand-written `precommit.yaml` that does not read back whole is never
  overwritten; the tab shows the pre-commit as broken instead of hiding it.
- **Open in editor** on a change card goes to the symbol as the file is now.

### For agents
- `patchlens status [--json]`: where the task stands and the one command to
  run next.
- `patchlens why <path#symbol> "…"`, `why --commit "…"`, `uses <a> <b>`: write
  the pre-commit through the CLI, always valid YAML.
- One table of exit codes for `wait` and `approved`: 0 approved, 1 not yet,
  4 comment, 5 no remote, 6 rejected, 7 stale. `wait` names the next command;
  `--json` on `approved`, `wait`, `inputs`.
- `patchlens pr-opened <url>` records the PR the agent opened; `gh` is asked
  too when installed.
- `npm run install-local` builds and installs the CLI and the extension as
  one build.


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
