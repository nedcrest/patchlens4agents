# The built-in PR template

Used for `lens/pr.md` when neither the repository nor the user gives a format
(the order is in `timeline.md`, "The PR text"). It comes from how a reviewer
reads: the problem first, then what to challenge, then the proof. `pr-draft`
writes raw material — the extract, the changes under their tiles, the commits;
rewrite it into this shape, do not paste it.

```markdown
# <TASK-ID>: <what the change does, as a plain sentence>

> **Merges after #<N>**, which <what it adds that this needs>.   ← only when order matters

<The problem, in one or two paragraphs, no heading: what goes wrong today and
what it costs — with a number where there is one. Then one sentence on what
this change does about it. Link the ticket.>

## What changed

<By component, in prose: what each part now does and why it is done this way.
What the diff cannot tell a reviewer. Not a file list — the diff has that.>

## Decisions worth checking

**1. <The decision, as one claim.>**
<Why this way and not the obvious other one; the evidence — a count, a query,
a case it handles.>

**2. …**

## Validation

| | |
| --- | --- |
| <the check or command> | <the result, with numbers> |
| <with the change / without it> | <what differs> |

<What was not verified, and why (no access, no data, needs production).>

## Not in this change

- <What it deliberately leaves alone, or decides later, and where that lives.>

## Follow-ups

- <Work this makes visible but does not do — with a ticket when there is one.>

## After merge

- <Steps someone must take once it is merged: a migration, a cache to clear, a flag.>
```

## Rules

- **Leave out a section that would be empty.** A one-line fix can be the
  opening paragraph and Validation alone.
- **Numbers, not adjectives.** "3 of 40 requests timed out, now none",
  not "improves reliability".
- **Decisions are what a reviewer should push back on** — a choice between two
  defensible options, a trade-off, a behaviour that changes. Not a list of
  everything done.
- **Validation says how it was checked**, so a reviewer can repeat it: the
  command, the data it ran on, the before and after. A comparison table with
  and without the change is the strongest form.
- **Reverses an earlier decision?** Say which and why, under its own heading
  ("What this reverses") — a reviewer who remembers the old one will ask.
- Several repositories: one PR per repository; each opening names the others
  and the order they merge in.
- For a reviewer who has not seen the lens: no "the lens", no tile ids, no
  "he asked".
