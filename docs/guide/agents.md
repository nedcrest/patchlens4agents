# What an agent does: the skill and the CLI

PatchLens does not drive an agent. An agent follows the **skill**
(`skill/lens/SKILL.md` and its `references/`; the extension installs it in
`~/.claude/skills/lens`), and the skill tells it which
`patchlens` command to run when. This page is the short version — useful if
you write your own agent's instructions, or want to know why an agent stopped.

## Drawing the lens

While the agent reads the code for a task:

```bash
patchlens init SBX-1 receipt-adds-up --title "The receipt's lines must add up to its total" --agent "Claude Code"
# …after each file it reads, it adds the tiles that file earned, in the YAML…
patchlens check .analysis/SBX-1-receipt-adds-up
```

`check` resolves every tile the way the tab will and prints the lines it
found, so the agent sees a symbol that landed on the wrong block before you
do (paths shortened here; `check` prints them in full):

```text
✓ ~/work/tinyshop/.analysis/SBX-1-receipt-adds-up/lens/analysis.yaml
  base ~/work/tinyshop · 10 tiles · 3 groups · 2 commit notes
  ✓ 26-28     tinyshop/pricing.py › line_price  | def line_price(unit_price: Decimal, qty: int) ->  …  return (unit_price * qty).quanti
  ✓ 31-35     tinyshop/pricing.py › apply_discount  | def apply_discount(amount: Decimal, code: str |  …  return amount * (1 - discount_ra
  ✓ 24-26     tinyshop/cart.py › Cart.subtotal  | def subtotal(self) -> Decimal:  …  return sum((line_price(i.unit_pr
  ✓ 7-16      tinyshop/receipt.py › render  | def render(cart: Cart) -> str:  …  return "\n".join(lines)
  …
  ✓ whole     tests/test_cart.py  (51 lines)
  10 resolved, 0 problems, 0 warnings
```

A lens with dbt models also gets the lineage graph printed, column by column,
and a warning when a model name exists twice in the workspace.

### The language of the lens

A lens may carry `lang: <code>` (`uk`, `de`…). `init` writes it from
`--lang`, else from `git config patchlens.lang`. The skill tells the agent to
write the explanatory prose in that language and keep identifiers, code and
technical terms in English — and never to translate a term. The tab marks the
page with that language. Details: [The lens in your language](analysis.md#the-lens-in-your-language)
and `skill/lens/references/format.md`.

## Every commit, push and pull request

The loop the skill makes an agent follow:

0. **Where does the task stand?** `patchlens status` answers in one call: the
   pre-commit, every approval, the comments waiting for an answer, the notes,
   the PR — and the one command to run next. It only reads.
1. **Read your comments**: `patchlens inputs`; act on them or answer
   (`patchlens inputs reply <id> "…"`, or `done <id> --reply "…"` when
   settled).
2. **Stage, then describe**: `patchlens precommit` writes `precommit.yaml` with
   every staged change; the agent writes the commit's reason and each change's
   with `patchlens why <path#symbol> "…"` (and `why --commit "…"`), and
   `patchlens uses <a> <b>` where one change calls another — the arrows of the
   logical layout. Through the CLI the file is always valid; a hand-edited one
   that does not read back whole is refused, never overwritten.
3. **Ask, and wait**: `patchlens approved commit`; if it is not approved,
   `patchlens wait --for commit` in the background — it costs nothing while
   you think, and wakes the agent when you approve, reject, comment or
   reply. Its exit code says which, and its last line, `next: …`, is the
   exact command to run. After a comment or a rejection the agent answers or
   reworks, and waits again.
4. **Check, then act**: woken, the agent runs `patchlens approved commit` on its
   own, and commits only if it says yes. Then `patchlens note-commit` carries
   the reasons into the commit's note.
5. **Before pushing**: `patchlens commits` (every commit has its note),
   `patchlens pr-draft` writes the PR text; the same ask–wait–check for
   `push`, then for `pr`. Once the agent opens the PR it runs `patchlens
   pr-opened <url>`, and the PR card turns teal.

`wait` and `approved` share one table of exit codes:

| Code | Means |
|---|---|
| 0 | approved — exactly what is there now |
| 1 | not approved yet |
| 4 | a comment or a reply from you (`wait`) |
| 6 | you rejected it; your reason is printed |
| 7 | stale: something changed after your approval |
| 3 | `wait` timed out |
| 5 | no remote: nothing to push |
| 2 | the command itself was wrong |

`status`, `approved`, `wait` and `inputs` take `--json` for the same answer as
data.

In a repository with no remote, `wait --for push` returns at once with
**LOCAL ONLY** (exit 5) and `approved push` says there is nothing to push.

There is no `patchlens approve`: only you approve, in the tab. Waking up is
not an approval either — the agent always asks `patchlens approved` itself.

## Git hooks

`patchlens hooks install` adds reminders to a repository's git hooks: before a
commit, what is staged against the lens and whether it is approved; after it,
whether the note is written; before a push, which commits still owe their
reasons. They never block anything.

## All the commands

`patchlens --help` lists them:

| Command | What it does |
|---|---|
| `status [--json]` | Where the task stands, and the one command to run next. |
| `check [lens]` | Checks a lens and resolves every tile. |
| `where <TASK-ID> [slug]` / `init <TASK-ID> <slug> [--lang …]` | Finds a task's lens folder, or makes one (in your language, with `--lang` or `git config patchlens.lang`). |
| `place [repo \| beside]` | Where a new `.analysis` goes when there is none ([Install](install.md#where-lenses-live)). |
| `precommit` | Describes what is staged, per function, for the agent's reasons. |
| `why <path#symbol> "…"`, `why --commit "…"`, `uses <a> <b>` | Writes one reason or one arrow into the pre-commit, always valid YAML. |
| `note-commit [rev]` | Writes a commit's note; the pre-commit reasons move into it. |
| `commits` | The task's commits, and which have their reasons. |
| `inputs [--all]`, `inputs reply <id> "…"`, `inputs seen\|done <id> [--reply "…"]` | Your comments as conversations, and the agent's answers. |
| `pr-draft` | Writes the pull request's text from the lens and the notes. |
| `pr-opened <url>` | Records the pull request the agent opened, so its card turns teal. |
| `approved commit\|push\|pr` | Whether you approved exactly what is there now: 0 yes, 1 not yet, 5 no remote, 6 you rejected it, 7 changed since your approval. |
| `wait --for commit\|push\|pr [--timeout 30m]` | Sleeps until you approve, reject, comment or reply. |
| `hooks install\|uninstall` | The git reminders. |
| `--version` | The build; your tab's approvals record theirs. |

A task's lens is found from `--lens <task folder>`, from the branch name — the
task key in any part of it, in any case (`SBX-1-…`, `alex/sbx-1/…`) — or from
`git config patchlens.lens <task folder>`.
