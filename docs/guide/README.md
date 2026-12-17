# The guide

PatchLens shows an AI coding agent's work on one task in a VS Code tab — what
it read, found and proposes, then each commit and the reason for each change —
and keeps the agent from committing, pushing or opening a pull request until
you approve.

- **New here?** [Install it and run it for the first time](install.md).
- **What you see in the tab**, one page each:
  - [Read a lens](analysis.md): the extract, the groups of tiles, the code
    behind them, the project tree, the dbt lineage graph.
  - [Comment for the agent](comments.md): a conversation with the agent — on a
    proposed change, a staged one, the whole commit, or words in the PR text —
    with Reply and Resolve.
  - Every diagram (the logical layout, the dbt lineage) keeps the layout you
    drag it into; **Spread out** and **Reset layout** on each.
  - [Commits](commits.md): each commit's changes, function by function, with
    why; laid out by file or by what uses what.
  - [Approvals](approvals.md): Pre-commit, Before push, the pull request —
    what you approve or reject with a reason, and when an approval stops
    holding.
- **[What an agent does](agents.md)**: the skill it follows and the
  `patchlens` commands it runs. Read it if you write your own agent's
  instructions, or want to know why an agent stopped.
- **[If something goes wrong](troubleshooting.md).**

The screenshots show two small made-up projects: *tinyshop* (a cart and a
receipt whose lines did not add up to the total) and a dbt project whose
customer lifetime value ignored refunds.
