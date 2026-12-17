# Comment for the agent

You can talk to the agent in the lens: about what it proposes, what it has
staged, the whole commit, or the pull request text. It reads your comments
before its next step — whichever agent follows the skill, in whatever terminal
— answers under each one, and you reply until it is settled. You do not have
to switch to the agent's chat, and the conversation stays with the task.

## Where you can comment

- On a **proposed** tile in the analysis (the dashed ones).
- On a **staged change** in [Pre-commit](approvals.md#pre-commit).
- On **the whole commit**: **Comment on the commit**, right under the
  pre-commit's description — for a question about the commit as a whole.
- On **the pull request text**: **Comment on the PR** under it, or select a
  few words or lines of the text and select **Add comment**, which appears at
  the end of your selection. The comment keeps the words you selected.

![The PR text with a sentence selected and a blue Add comment button at the end of the selection.](img/pr-select.png)

Select **Comment**, write, and select **Send to the agent**. **Cancel** keeps
nothing.

![Proposed tiles of the tinyshop lens. Under "A rounded line price", a conversation: the question, the agent's answer, "the agent marked it done — resolve it, or reply if it is not", and Reply and Resolve. Under "The receipt stops rounding on its own", a new comment being written, with Send to the agent and Cancel.](img/comments-plan.png)

## What happens to it

A comment is a conversation: your words, the agent's answers under them (↳),
your replies (↪). Under each comment:

- **Reply** — answer the agent. The comment is open again, and an agent
  waiting for your approval wakes up to answer you.
- **Resolve** — it is settled. Only you close a conversation; the agent can
  say it is done, not close it.

It has one of these states, shown at its start:

| | State | Means |
|---|---|---|
| ● | **open** | The agent has not read it — or your latest reply — yet. A line under the timeline counts these: "1 comment waits for the agent to read". |
| 👁 | **seen** | The agent has read it or answered; your turn, or its work. |
| ☑ | **done by the agent** | The agent acted on it — perhaps in another shape than you asked; its answer says how and why. Resolve it, or reply if it is not settled. |
| ✓ | **resolved** | You closed it. A reply opens it again. |

The agent answers in the language you wrote in. Everything is kept in the
task's lens (`lens/inputs.jsonl`), with the task, not in a terminal.

## Old comments

A comment belongs to a piece of code, not to one commit, so it would come back
every time that function changes again. PatchLens keeps it out of the way:

- a comment you resolved stays in view until the task's next commit, so you
  read the last answer in the round it belongs to;
- after that commit it folds into **✓ N earlier comments, settled** — select
  it to read them again.

Every comment you have not resolved stays in view — open, seen, or marked
done by the agent — until you resolve it.
