# Comment for the agent

You can leave the agent a note on what it proposes or on what it has staged.
It reads your notes before its next step — whichever agent follows the skill,
in whatever terminal — and answers under each one. You do not have to switch to the agent's
chat, and the note stays next to the code it is about.

## Where you can comment

- On a **proposed** tile in the analysis (the dashed ones).
- On a **staged change** in [Pre-commit](approvals.md#pre-commit).

Select **Comment**, write, and select **Send to the agent**. **Cancel** keeps
nothing.

![Proposed tiles of the tinyshop lens. Under "A rounded line price", an earlier comment opened from its toggle: the question, "done", and the agent's answer. Under "The receipt stops rounding on its own", a new comment being written, with Send to the agent and Cancel.](img/comments-plan.png)

## What happens to it

A comment has one of three states, shown at its start:

| | State | Means |
|---|---|---|
| ● | **open** | The agent has not read it yet. A line under the timeline counts these: "1 comment waits for the agent to read". |
| 👁 | **seen** | The agent has read it and is not acting on it yet; its answer says why. |
| ✓ | **done** | The agent acted on it — perhaps in another shape than you asked; its answer says how and why. |

The agent answers in the language you wrote in.

## Old comments

A comment belongs to a piece of code, not to one commit, so it would come back
every time that function changes again. PatchLens keeps it out of the way:

- while the agent's answer is new (given after the task's last commit), the
  comment stays open under the change, so you read it in the round it belongs
  to;
- after the next commit it folds into **✓ N earlier comments, done** — select
  it to read them again.

Open and seen comments always stay in view.
