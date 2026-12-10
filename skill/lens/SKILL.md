---
name: lens
description: Draw a lens of a task — the map of the code it touches (files, classes, methods, CTEs, dbt models), with a caption each and the changes you propose — as a YAML file the user opens in VS Code (PatchLens); and after each commit of the task, a note of why each change was made. Use during discovery of any task with a ticket or a CONTEXT.md, when you propose a plan, after committing on a task, before pushing, and when the user asks for a lens ("/lens", "намалюй лінзу", "покажи на лінзі").
---

# Lens

A lens is `.analysis/<TASK-ID>-<slug>/lens/analysis.yaml`, beside the
repositories. The PatchLens extension draws it in a VS Code tab: the extract on
top, groups as dropdowns, tiles with a caption and the code behind a toggle, and
a project tree on the left with every element the task touches coloured by its
group. The user thinks visually and works on codebases too big to hold in his
head; the lens is how he sees a task. **A lens he has to debug is worse than
none** — so you check it before he sees it.

It draws what your analysis **found** (codebase search, reading, the
analysis skills) — it is not a reason to scan more code, and PatchLens itself
never searches or indexes anything.

## When

- Discovery of a task with a ticket: start the lens when you start reading code,
  next to CONTEXT.md (after `jira-corpus`, before or with `save-context`).
- You propose a plan: add `status: proposed` tiles with the change and its why.
- You commit on the task, or are about to push: see "Commits and push".
- He asks for one.

Not for a one-file fix or a question answered in a sentence.

## Steps

1. **Where.** `patchlens where <TASK-ID> [slug]` prints the folder (an existing
   `<TASK-ID>-*` folder wins). New: `patchlens init <TASK-ID> <slug> --title "…"
   --agent "<you>"`. Task id as in `save-context`: the Jira key;
   `<repo>-PR-<N>` for work on someone else's pull request; otherwise ask.
   `--root <dir>` (on `where` and `init`) when the nearest `.analysis` up from
   the cwd is not the one.
2. **Grow it while you read.** `init` before the first file. After each file
   you read, add the tiles it earned (Edit the YAML) — even rough, in one
   group; regroup later. Not all at the end from memory: the order you read in
   is half the map.
3. **Group by flow, in explanation order** — the order you would explain it in:
   config → build → serve; source → staging → mart; DAG → landing → model →
   export. Never alphabetical.
4. **Check.** `patchlens check <lens folder>` until `0 problems`. It resolves
   every symbol with the extension's resolver and prints the lines it found:
   read them — a symbol can resolve to the wrong block. Fix warnings unless you
   can say why not. What each message means: `references/check-failures.md`.
5. **Extract last.** Three short paragraphs: the task, what was found, the plan.
   A read-only lens ("how does X work") has no plan: write **Look at first:**
   (the tiles to open, in order) and the open questions instead, and no
   proposed tiles.
6. **Tell him** where it is, how many tiles, and what to open first.

## The shape

```yaml
# yaml-language-server: $schema=<written by patchlens init>
version: 1
task: SHOP-1234
title: "Invoice import → split the weekly pull"
created: 2026-12-10
agent: "Claude Code (opus-5.5)"
extract: |
  **The task:** …  **What was found:** …  **The plan:** …
groups:
  - title: "1 · Ingestion — where the file comes from"
    summary: One sentence: why this group matters to the task.
    tiles:
      - id: pull                                   # only when something links here
        title: InvoicePull.download
        path: billing/jobs/invoices/pull.py   # from the folder holding .analysis
        symbol: InvoicePull.download               # dotted; see references/symbols.md
        summary: Downloads one week per run; the retry wraps the whole week, not a day.
        links: [{ to: stg, label: feeds }]
        tiles: []                                  # children: methods of a class, CTEs of a model
      - id: stg
        title: stg_invoices
        dbt: stg_invoices                     # a dbt model by name, instead of path
        symbol: deduplicated                       # a CTE in it
        summary: Keeps the latest copy of each invoice; this is where duplicates die.
  - title: "2 · Proposed"
    tiles:
      - title: Retry per day
        path: billing/jobs/invoices/pull.py
        symbol: InvoicePull.download
        status: proposed
        summary: Retry each day separately, so one bad day stops costing the week.
        change:
          why: A failed Tuesday currently re-downloads Monday too.
          old: |
            for attempt in retry(3):
                rows = self.fetch_week(week)
          new: |
            rows = [r for day in week.days for r in retry(3)(self.fetch_day)(day)]
```

Every field, and the commit note's: `references/format.md`. How to name a
symbol in Python, SQL/Jinja, dbt, Kotlin (DSL blocks), Rust, TS, YAML, TOML,
HTML templates, Markdown sections: `references/symbols.md`. A full real lens:
`references/example-python-service.yaml`.

## Rules

- 3–7 top-level groups; at most 40 tiles in one lens.
- Caption: 1–2 sentences, ≤ 35 words, plain words — **why it matters for this
  task**, not what the code obviously does. "Walks the repo" is useless;
  "Walk #2: the same filters as `_chunk_repo`, so the two can drift" is the tile.
- A tile with code has a `symbol`. `range` only where no symbol exists (`check`
  warns only where one could exist). `path` alone means the whole file.
- Children (`tiles:`) are what a reader opens next: methods of a class, CTEs of
  a model, or the helpers a function calls — those may live in other files.
- Links only where the flow is not obvious (calls across files, reads, feeds),
  with a label. Ids only on tiles something links to.
- Proposed tiles: `change.why` always — the sentence a reviewer needs.
- Paths start at the folder that holds `.analysis`: with `~/src/.analysis`,
  `billing/jobs/x.py`; with `<repo>/.analysis`, `dags/x.py`.
- English, technical, like CONTEXT.md.

## The timeline: pre-commit, commits, push, PR

PatchLens shows him where the task stands — Analysis › commits › Pre-commit ›
Before push › PR. Git knows *what* changed; you write *why*; **he approves,
you act**. PatchLens itself never pushes.

- **Before every step on the task**: `patchlens inputs` — his comments (on
  proposed tiles and pre-commit changes). Act on them or answer:
  `patchlens inputs done <id> --reply "…"` (or `seen`).
- **Before committing**: stage, then `patchlens precommit`. Write in
  `lens/precommit.yaml` the commit's `why` and each change's — one sentence,
  what it is *for*; a reason several changes share goes in the commit's `why`;
  `tile: <id>` when a change carries out an analysis tile. He reviews it in
  the Pre-commit view and may comment; read the comments before committing.
- **After committing**: `patchlens note-commit` — it carries the pre-commit
  whys into `lens/commits/<sha>.yaml` (without them it starts from the commit
  message). Fill what is left.
- **Before pushing**: `patchlens commits` until every commit is ✓, then
  `patchlens approved push` must exit 0. If it does not, ask him to approve in
  "Before push" and **do not push**. A commit after his approval makes it
  stale — ask again.
- **The PR**: `patchlens pr-draft`, edit `lens/pr.md` (first line = title),
  ask him to approve it in the lens; when `patchlens approved pr` exits 0:
  `gh pr create --draft --title "<first line>" --body-file <the rest>`. Always
  a draft; never mark it ready or merge — that is his.
- **Once per repository**: `patchlens hooks install` — reminders at commit
  and push; they never block.
- The lens is found from the branch name (`SHOP-1234-…`), else
  `git config patchlens.lens <task folder>`, else `--lens <task folder>`. On a
  default branch, `git: [{ since: <sha> }]` in the lens says where the task's
  commits start.

## Lens and CONTEXT.md

CONTEXT.md is the narrative — what was read, decided, ruled out, and why. The
lens is the map — where things are and what is proposed. CONTEXT.md links to
the lens and does not list files and symbols; the extract does not repeat
CONTEXT.md's argument. When code changes, both are rewritten, not appended.
