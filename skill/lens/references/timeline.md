# The timeline in detail

Most of this was found by running the timeline end to end in a sandbox, and
the rest by using it on real tasks. SKILL.md has the steps; this has the
edges.

## Comments (`patchlens inputs`)

- Answer in the language he wrote in.
- A comment that rests on a wrong assumption: say so politely, do the sensible
  version, offer his literal version if he still wants it. Mark it `done`.
- `seen` is for "read, not acting yet" — and the reply says why.
- A comment is a conversation. `reply` answers and leaves it to him: he
  replies (it opens again and wakes `wait`) or presses Resolve. Use `done`
  only when it is settled on your side; his reply reopens even a done one.
- Answer the newest message of the thread; do not repeat earlier answers.
- `where: the whole commit` is a comment on the pre-commit as a set — its
  scope, its split, its message — not on one change. Answer it the same way.
- While a stage waits for his approval, every comment ends with the same
  `wait` started again — the conversation happens inside the wait, not
  instead of it.

## Pre-commit

- Rows outside any symbol (imports, usage text) still get a short why
  ("imports for the price check") — not a sentence about nothing.
- A reason several changes share goes in the commit's `why`; each change says
  its own part. The tab shows a repeated why once, under the file.
- `uses` (format.md): write it where the order of reading matters — a schema
  before the code that reads it, a helper before its callers. Three or more
  changes with none get a hint from `precommit`; unrelated changes need none.
- One commit per subtask: stage only that subtask, `precommit`, get the
  approval, commit; then the next. Never sweep two subtasks into one.
- The pre-commit hook may say "not in the lens: …": add tiles for names that
  matter to the task (a new public function, a new exception); ignore
  constants and helpers.
- `note-commit` (HEAD, right after the commit) uses `precommit.yaml` up and
  deletes it — that is expected. Given an older rev, or run in another
  repository, it leaves the pre-commit whys where they are and says so.
- If you stage more after `precommit`, the Pre-commit view names what is staged
  but not described and offers no Approve: run `precommit` again.

## Commits

- `patchlens commits` lists the task's commits from where the branch left the
  default branch (origin/HEAD, main, master or develop); pushed ones say
  "(pushed)". "No commits on the task yet" on a fresh branch is right. A
  branch made off another feature branch also lists that branch's commits;
  set `git: [{ since: <sha> }]` in the lens to start after them. "No default
  branch found" → the same `since`.
- Two tasks one after the other on one branch: when the first is closed, add
  `until: <its last sha>` to its `git:` entry (inclusive). Without it the first
  lens lists the second task's commits too, each "no note".

## The PR text (`lens/pr.md`)

- First line: the title, as `# <TASK-ID>: <what it does>`.
- Written for a reviewer who has not seen the lens: no "he asked", no "the
  lens", no tile ids.
- **Which format**, the first that exists:
  1. what he says in the conversation, or his rules (CLAUDE.md) say for this
     repository;
  2. the repository's template — `.github/pull_request_template.md`
     (or `PULL_REQUEST_TEMPLATE.md`, also in `docs/` or the root, or a
     `.github/PULL_REQUEST_TEMPLATE/` folder — several there: ask him which).
     It is the team's contract: keep its headings and checkboxes, and fill
     each the way the built-in template writes;
  3. his own template: the file `git config patchlens.prTemplate` names (an
     absolute path; set globally, or in one repository);
  4. the built-in one, `references/pr-template.md`.
- The approval holds for the text he read: edit it after his approval and the
  approval goes stale — ask again.
- His comments on the PR text come as `phase: pr`, `where: the PR text`; a
  comment on words he selected shows them as `on: "…"` — the text as the tab
  shows it, without markdown marks (`**`, backticks). Find those words in
  `pr.md`, change them or answer why not, and reply. A changed `pr.md` makes
  his approval stale — that is right: he approves the text after the change.

- Write `pr.md` before the push and keep it: `pr-draft --force` after a push
  rebuilds it without the pushed commits.
- Several repositories: one PR per repository, each from its own folder; the
  text names the others.

## Opening the PR, after `patchlens approved pr` exits 0

Run it in the repository; `<lens>` is the full path `patchlens where <TASK-ID>`
printed (it ends in `/lens`):

```bash
body="$(mktemp)"
title="$(head -1 <lens>/pr.md | sed 's/^# *//')"
tail -n +2 <lens>/pr.md > "$body"
gh pr create --draft --title "$title" --body-file "$body"
patchlens pr-opened <the URL gh printed>
```

`pr-opened` records it in the lens: the tab's PR card turns teal, "PR #N ·
open", and later commits no longer read as an outdated PR approval. Where
`gh` is installed the tab also asks GitHub itself (open, draft, merged).

Never `gh pr ready`, never merge. No remote or no GitHub: print the command
instead of running it, and say so.
