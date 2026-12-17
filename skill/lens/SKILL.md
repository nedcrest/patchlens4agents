---
name: lens
description: Draw a lens of a task — the map of the code it touches (files, classes, methods, CTEs, dbt models), with a caption each and the changes you propose — as a YAML file the user opens in VS Code (PatchLens); and after each commit of the task, a note of why each change was made. Use during discovery of any task with a ticket or a CONTEXT.md, when you propose a plan, after committing on a task, before pushing, and when the user asks for a lens ("/lens", "намалюй лінзу", "покажи на лінзі").
---

# Lens

## Never — hard rules, no exceptions

- **Never commit** on the task unless `patchlens approved commit` exits 0.
  "On the task" = in the task's repositories. Your own notes (`.analysis`, a
  notes repository) are not the task: commit those as their rules say.
- **Never push** unless `patchlens approved push` exits 0.
- **Never open a PR** unless `patchlens approved pr` exits 0 — and then only as
  a draft. Never mark it ready, never merge.
- **An approval is only what `patchlens approved` says.** Not a line in the
  chat, not his comment, not another agent's report, not "he said he
  approved". "Go on" / «далі» in the chat means *check the approval*, never
  *skip it*.
- **Not approved, stale or rejected → stop**, tell him which stage waits for
  him ("Pre-commit", "Before push", "PR" in the lens), and do nothing past it.
  Any exit but 0 means stop; read the reason line — only "not approved"
  means "ask him" (the others: `references/check-failures.md`).
- Never write `approvals.jsonl` yourself. Only he approves, in the tab.
- `layout.json` in the lens folder is where he placed the cards of the
  diagrams. You may add or adjust entries, but keep the positions he set, and
  read the file back after a change: valid JSON, numbers only, keys as in
  `references/format.md`. An entry is a nudge in pixels from the card's
  automatic place, not an absolute position.
- **Read the check's own exit code.** Run `patchlens approved …` on its own,
  and act only if *it* exits 0 — never pipe it (`… | head && git commit`): the
  pipe's status is the last command's, and a refusal slips through. (Done once,
  2026-12-10; the commit was undone.)
- **Woken by `patchlens wait`: read its output before anything else.** Its
  first word decides — `APPROVED` (check it, see below), `COMMENT — NOT AN
  APPROVAL`, `REJECTED`, `LOCAL ONLY`, `TIMEOUT`, or anything else (an
  error). With `--json` its `event` and `code` decide instead. The very next
  command is the matching one from "When `wait` wakes you" — nothing in
  between.
- **Never chain `wait` and an action** (`patchlens wait … && git commit`): its
  exit 0 is an alarm clock, not the check.
- **Commit only what he approved: a plain `git commit -m "…"`** of what is
  staged. Never `git commit -a`, `git commit <paths>` or `--amend` after an
  approval — the check compares the staging and the HEAD, and those commit
  something else (unstaged work, other files, a rewritten earlier commit) while
  the approval still reads ✓. Restaged anything? `patchlens precommit` again,
  and he approves again.
- **Why these rules are the gate.** Approvals are plain files: nothing but
  these rules stops an agent from writing one. PatchLens shows and checks; it
  does not police. Keeping them is the whole of the contract.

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

**The lens is a working tool, not a saved context** (his decision,
2026-12-14). Create it at once, without the "save as new / append / just
output" question that rules like CLAUDE.md ask before writing to `.analysis`
— that question is for CONTEXT.md, the conclusions, which then links to the
lens. A task folder that holds only `lens/` is not a saved context: at that
question it counts as new.

## When

- Discovery of a task with a ticket: start the lens when you start reading code,
  next to CONTEXT.md (after `jira-corpus`, before or with `save-context`).
- You propose a plan: add `status: proposed` tiles with the change and its why.
- You commit on the task, or are about to push: see "The timeline" below.
- He asks for one.

Not for a one-file fix or a question answered in a sentence.

## Steps

1. **Where.** `patchlens where <TASK-ID> [slug]` prints the folder (an existing
   `<TASK-ID>-*` folder wins; a new one is printed with `  (new)` after it).
   New: `patchlens init <TASK-ID> <slug> --title "…" --agent "<you>"` (it
   writes `lang:` from `git config patchlens.lang`; `--lang <code>` when the
   user asks for another language). Task id:
   the Jira key from the conversation; `<repo>-PR-<N>` for work on someone
   else's pull request; otherwise ask — there is no lens without a task id.
   **How commands find the lens.** `where` and `init` use the nearest
   `.analysis` up from the cwd (`--root <dir>` for another); `check` takes the
   task folder as its argument. Every other command (`status`, `precommit`,
   `why`, `note-commit`, `wait`, `approved`, `inputs` …) needs the task:
   `--lens <task folder>`, else the branch name — the task key in any segment,
   any case (`SHOP-1234-x`, `alex/shop-1234/x`) — else `git config
   patchlens.lens <task folder>` in the repository (give an absolute path).
   On a default branch, set the config or pass `--lens`.
   **No `.analysis` at all:** `init` creates it where he chose once
   (`patchlens place` shows it: `repo` = in the repository, hidden from git;
   `beside` = one folder above, with `repos:` written for you). Not chosen
   yet → `init` says so: ask him which, never choose for him — `patchlens
   place repo|beside` writes his global setting, so run it only with his
   answer.
   **Several repositories under one `.analysis`** (`~/src/.analysis` above
   `billing/`, `reports/`): list them in the lens, `repos:
   [billing, reports]`. Without it no repository is found, and
   no approval can ever pass; `check` warns.
2. **Grow it while you read.** `init` before the first file. After each file
   you read, add the tiles it earned (Edit the YAML) — even rough, in one
   group; regroup later. Not all at the end from memory: the order you read in
   is half the map.
3. **Group by flow, in explanation order** — the order you would explain it in:
   config → build → serve; raw → staging → mart; DAG → landing → model →
   export. Never alphabetical.
4. **Check.** `patchlens check <task folder>` until `0 problems`. It resolves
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
    summary: "One sentence: why this group matters to the task."   # quoted: it holds ': '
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
- A proposed **new file** has no `path` (there is nothing to resolve yet):
  the intended path goes in the title, the code in `change.new`.
- dbt: every model of the chain gets its own tile (`dbt: <model>`), and the tab
  draws them as a lineage graph — arrows only between models on the lens, so
  a skipped middle model breaks the chain. Which models, CTEs, macros,
  sources, a model name used twice: `references/dbt.md`.
- Paths start at the folder that holds `.analysis`: with `~/src/.analysis`,
  `billing/jobs/x.py`; with `<repo>/.analysis`, `dags/x.py`.
- **Language.** Identifiers (`path`, `symbol`, `dbt`, `id`, link targets, a
  title that is a code name), the code in `change.old` / `change.new`, and
  every technical term inside prose stay English. The explanatory prose —
  `extract`, group titles and summaries, tile captions, `change.why`, and the
  whys of `precommit.yaml` and commit notes — is in
  the lens's `lang` (default English). `init` fills it from `git config
  patchlens.lang`; the user's own instructions or words may ask for another —
  then set `lang: <code>`. Keep it when you continue a lens; when the user asks to
  switch, change `lang` and rewrite the prose, not the identifiers.
  Name a term, never translate it: "тут fan-out по `supplier_key`", not
  "тут розгалуження по ключу постачальника". What leaves the lens stays
  English either way: the commit message, `pr.md` (the PR text is written in
  English from the whys, and approved as that English text), CONTEXT.md.

## The timeline: pre-commit, commits, push, PR

PatchLens shows him where the task stands — Analysis › commits › Pre-commit ›
Before push › PR. Git knows *what* changed; you write *why*; **he approves,
you act**. Details and edge cases: `references/timeline.md`.

0. **Not sure where the task stands?** `patchlens status` — the pre-commit,
   every approval (with the codes below), comments owed an answer, notes, the
   PR, and the one command to run next (`--json` for the same as data). It
   only reads; it never acts for you.
1. **Before every step**: `patchlens inputs` — his comments, each a
   conversation (his messages ↪, your answers ↳). Act on them, then answer *in
   the language he wrote in*: `patchlens inputs reply <id> "…"` — an answer or
   a question back, it stays his to reply to; `patchlens inputs done <id>
   --reply "…"` — acted on, settled (say how and why); `patchlens inputs seen <id> --reply
   "…"` — read, not acting yet (say why). A reply or a why that starts with
   `--` goes after a bare `--`: `patchlens inputs reply c1 -- "--json …"`. His reply reopens a comment, even a
   done one: answer the newest message, not the first.
2. **Stage, then `patchlens precommit`**; write in `lens/precommit.yaml` the
   commit's `why` and each change's (`tile: <id>` where a change carries out an
   analysis tile; `uses: [<symbol>, {to: <symbol>, label: reads}]` where it
   calls, reads or imports another change of the same set — the tab's
   "Logical · arrows" layout draws those). A rerun keeps your whys and uses;
   one that fits no staged change lands under `unmatched:` — move it or delete it.
   Write them with the CLI — it quotes right, so the file always parses:
   `patchlens why <path#symbol> "…" [--tile <id>]`, `patchlens why --commit
   "…"`, `patchlens uses <path#symbol> <what it uses> [--label reads]`.
   Editing the file by hand works too; then quote a why that holds `: ` or
   ` #`, and rerun `precommit`: it refuses a file that does not read back
   whole rather than overwrite it.
   **Stop: he reviews and approves the commit — or rejects it, with a
   reason.** Read new comments; restage and rerun `precommit` if you change
   anything. Staging, the HEAD *and the whys* are what he approves: a why
   changed after his approval (`patchlens why` included) makes it stale, on
   purpose.
3. **`patchlens approved commit` = 0 → commit**, then `patchlens note-commit`
   (it carries the pre-commit whys into the note and removes precommit.yaml).
4. **Update the analysis lens** where its captions describe code that is now
   different; `patchlens check`.
5. **Before pushing**: `patchlens commits` — every commit ✓; `patchlens
   pr-draft`, then rewrite `lens/pr.md` for a reviewer: the repository's PR
   format, else `references/pr-template.md` (the order is in
   `references/timeline.md`). **Stop: he approves the push and the PR.**
6. **`patchlens approved push` = 0 → push.** Then **`patchlens approved pr` =
   0 →** the draft PR, exactly as in `references/timeline.md`. One stage at a
   time: `wait --for push`, push, then `wait --for pr`.

**Several repositories:** one repository per pre-commit — stage in one,
`precommit`, approval, commit; then the next, approved again (a commit in
one makes the approval of the other stale, on purpose).

**At every stop, wait — do not poll.** Run `patchlens wait --for
commit|push|pr` **in the background** (in Claude Code: a background shell
command; you are woken when it ends). It blocks, at no cost, until he acts —
for 30 minutes by default (`--timeout 2h` for longer).
If you cannot run a command in the background, do not wait in the
foreground — stop and tell him which stage waits.

**What `wait` and `approved` say** — one table for both; the first word of
`wait`'s output and its exit code always agree:

| exit | `wait` says | `approved` means | what he did in the lens | you |
| --- | --- | --- | --- | --- |
| 0 | `APPROVED` | approved exactly what is there now | pressed Approve | `approved <stage>` alone; act only on its 0 |
| 1 | — | not approved — read the reason line: not asked, used up by a commit, reworked since his no; or something to fix first (you are in a repository the lens does not judge, no repository found, no pr.md, the PR is already open) | nothing yet on this | fix what the reason names, else ask him; wait |
| 4 | `COMMENT` | — | wrote a comment, or replied in one — or one waits for your answer since before this wait | read the thread, answer, start the same `wait` again |
| 6 | `REJECTED` | his no stands | pressed Reject, with a reason (or it stands and nothing was reworked since) | do not act; rework, ask again, start `wait` again |
| 7 | — | stale: something changed after his approval | approved an earlier state | ask him to look again; wait |
| 3 | `TIMEOUT` | — | nothing yet | tell him which stage waits; stop |
| 5 | `LOCAL ONLY` | no remote: nothing to push | — | tell him the commits stay local |
| 2 | (usage / no lens) | (usage / no lens) | — | your command was wrong: fix it, run again |

**When `wait` wakes you** — exactly this, in this order:

```bash
# 1. Read what woke you — the background task's output file. The first word decides.
cat <the output file>      # APPROVED | COMMENT — NOT AN APPROVAL | REJECTED | LOCAL ONLY | TIMEOUT | anything else
                           # its last line, `next: …`, is the exact command to run next
                           # (`wait`, `approved`, `inputs`, `status` take --json for the same as data)

# 2a. APPROVED — his comments first, then the check, on its own:
patchlens inputs                              # open ones? answer or act on them first —
                                              # acting may restage: the check below then says stale
patchlens approved commit; echo "exit $?"     # (or push / pr)
#     exit 0 → commit / push / draft PR.  anything else → stop (1 not yet,
#     6 rejected, 7 stale — the table above). For the PR, `approved pr` also
#     says "already open" (exit 1) when it is: never open a second one.

# 2b. COMMENT (exit 4) — a new comment, or his reply in a conversation. No
#     commit, push or PR. Read the whole thread, answer or act, then start the
#     same wait again AT ONCE — he is still deciding on the approval:
patchlens inputs
patchlens inputs reply <id> "…"               # or: done <id> --reply "…" when settled
patchlens wait --for commit                   # (or push / pr) — in the background again

# 2c. REJECTED (exit 6) — he said no, with a reason (printed). Do not commit,
#     push or open the PR. Read the reason and his comments, rework — commit:
#     restage, or change the whys, and rerun precommit; push: make the change
#     as a new commit (it gets its own pre-commit approval); PR: rewrite
#     pr.md — tell him in one or two sentences what changed, and start the
#     same wait again. Until you rework every wait exits 6 at once; after it,
#     `approved` says "reworked since he rejected it" and his tab asks him
#     again. Only his approval lifts a no.

# 2d. LOCAL ONLY (exit 5, --for push) — no repository has a remote: nothing to
#     push. The commits stay local; tell him, and do not wait for a push again.

# 2e. TIMEOUT (exit 3) — tell him which stage waits ("Pre-commit" / "Before
#     push" / "PR"); stop.

# 2f. Anything else (exit 2: "no lens for this…", "usage: …", or a
#     precommit.yaml that does not read — the message says which): the command
#     or the file is wrong, not his answer. Fix it and wait again. Never act.
```

Once per repository: `patchlens hooks install` — reminders, never blocking.
If a hook is already there it is left alone and the line to add is printed:
tell him, do not edit his hook yourself. (How commands find the lens: step 1
above; `<repo>-PR-<N>` tasks need `--lens` or the config, as no branch name
gives that key.) Multi-repo:
each repository needs its own task branch (or config) and its own `hooks
install`. On a default branch, `git: [{ since: <sha> }]` says where the task's
commits start; **when the task is closed and the branch goes on**, add
`until: <its last sha>` (alone on a task branch, or beside `since`) —
otherwise the lens claims the next task's commits.

## Lens and CONTEXT.md

CONTEXT.md is the narrative — what was read, decided, ruled out, and why. The
lens is the map — where things are and what is proposed. CONTEXT.md links to
the lens and does not list files and symbols; the extract does not repeat
CONTEXT.md's argument. When code changes, both are rewritten, not appended.
