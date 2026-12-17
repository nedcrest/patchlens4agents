# Approve a commit, a push, a pull request

An agent that follows the PatchLens skill stops at three kinds of step:
before every commit, before it pushes, and before it opens a pull request. Each
time the tab shows exactly what it is about to do, and the agent waits — at no
cost — until you press **Approve**. Then it checks the approval with
`patchlens approved`, and goes on only if that says yes. If you do not answer
within 30 minutes, it stops waiting and tells you which stage waits for you.

When the agent waits for you, a line under the timeline says so: "The agent
waits for your approval: the commit, …". The timeline's buttons say each
stage's state: **Pre-commit** says **your approval**, **✓ approved**, **↻
approve again** or **✗ rejected**; **Before push** says **your approval**,
**approved** or **approval outdated** (**Local only** where there is no
remote); **PR** says the same, or **rejected** — and once it is open, the
teal **PR #N · open** (draft, merged or closed).

## Pre-commit

What the agent has staged, not committed yet: each change with its reason, the
commit's reason on top, your comments under the changes, and **Approve
commit**.

![The Pre-commit view: "Staged, not committed yet" and the commit's reason; under it Comment on the commit and a conversation about the whole commit — the question, the agent's answers, two replies, Reply and Resolve; the Commit box "The agent waits for your approval" with Approve commit and Reject commit…; the staged changes by file, each with its reason.](img/precommit.png)

Approve when what you see is what should go in. Not happy? Leave a
[comment](comments.md) instead: the agent answers, changes what it staged if
needed, and asks again. Or say no outright: **Reject commit…**, write why,
and **Reject with this reason**. The stage turns red (**✗ rejected**), the
agent is woken with your reason, does not commit, reworks it and asks again.
A rejection holds until you approve.

When what is staged is not what the agent described — a file staged after it
wrote its reasons, or a change in another repository of the task — there is no
**Approve commit**: a warning stands in its place and names the difference.
Ask the agent to run `patchlens precommit` again; then approve.

## Before push

Every commit of the task that is not pushed yet, with all their changes, where
the push goes (`branch → origin/branch`), and **Approve push**. Changes that
do not carry out any tile of the analysis stand under **Not linked to an
analysis tile** — worth a second look: they were not in the plan you read.

A repository with no remote has nowhere to push: the stage is called **Local
only** instead, still lists the commits for a review together, and asks for no
approval. The agent is told there is nothing to push and does not wait for
one.

![Before push: "1 commit not pushed", the Push box with the branch and its upstream, the commit d47354b, and Approve push; below, its three changes under "Not linked to an analysis tile".](img/before-push.png)

## The pull request

The title and text the agent drafted for the pull request, as a reviewer will
read them, and **Approve PR (draft)**. The agent opens it as a **draft** and
never marks it ready or merges it — that stays yours. Comment on the text, or
on words you select in it ([Comment for the agent](comments.md)); **Reject
PR…** says no with a reason, as for a commit.

![The timeline with a teal card "PR #42 · open", and the PR view saying "Open on the remote. Commits pushed to its branch go into it." with the link to the pull request.](img/pr-open.png)

Once the pull request is open on the remote, its card turns teal — **PR #N ·
open** (or draft, merged, closed) — and links to it. The approval was for
opening it; commits pushed to its branch afterwards go into it, so they no
longer show it as outdated. PatchLens learns this from GitHub's `gh` for the
task's own branch when `gh` is installed, or from the agent, which records
the PR it opened (`patchlens pr-opened`). Another task's branch checked out in
the same repository never lends its PR to this lens.

The text follows your repository's pull request template when it has one
(`.github/pull_request_template.md`). Otherwise the agent uses yours — point
`git config patchlens.prTemplate` at a file, globally or in one repository —
or the built-in one: the problem first, then the decisions worth a second
look, then how it was validated.

![The PR view, scrolled down: the PR text's sections Tests and For the reviewer, Approve PR (draft) and Reject PR…; under them the comments on the PR text — one on a selected phrase, quoted above it, with the agent's answer.](img/pr.png)

## When an approval stops holding

An approval is for exactly what you saw:

- a **commit** approval: what was staged and the commit it would go on top of;
- a **push** approval: the commits it would push;
- a **PR** approval: the text word for word, and the commits as they were.

Anything different afterwards — one more line staged, a new commit, an edited
sentence in the PR text — and the approval is **outdated**: the agent cannot
go on until you look again. That is on purpose. The stage's box says what
changed — for example, which commit the repository moved to since.

## What PatchLens can and cannot enforce

Approvals are small files next to the lens. PatchLens checks them carefully —
against the staging, the commits and the text — but a program that ignores
the skill could write one itself, as it could run `git push` without asking.
The skill forbids both in plain words; PatchLens shows you every step and
makes skipping one visible, but it is not a lock. Keep your usual protections
(branch protection, reviews) where they matter.
