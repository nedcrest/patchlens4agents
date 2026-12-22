# If something goes wrong

**The agent says `patchlens: command not found`.** The command is not
installed, or its folder is not on the PATH of the agent's shell. Run
**PatchLens: Install the patchlens Command and the Skill** from the command
palette; if it says `~/.local/bin is not on PATH`, add
`export PATH="$HOME/.local/bin:$PATH"` to your shell profile and start the
agent from a new terminal.

**The install command says a `patchlens` or the skill "is not PatchLens's own
install, left as it is".** Something else is already there — most often your
own link into a checkout of PatchLens. PatchLens never replaces it. Keep it, or
delete it and run the command again to get the extension's own.

**A yellow strip says a newer PatchLens is installed.** PatchLens was
reinstalled from source and this window still runs the old build. Select **Reload
Window**; until then **Approve** refuses. See [After an
update](install.md#after-an-update).

**Instead of Approve commit, a warning says "What is staged is not what the
agent described".** Something was staged after the agent wrote its reasons, or
something is staged in another repository of the task. Ask the agent to run
`patchlens precommit` again; it describes the rest, and you look again.

**The agent says the approval is "stale" or "outdated".** Something changed
after you approved — a line staged, a reason rewritten, the PR text edited.
Open the stage in the timeline, look at what is there now, and approve again.
After a commit, the next pre-commit simply waits: your last approval went into
that commit, and nothing is outdated.

**Pre-commit says "precommit.yaml broken" and there is nothing to approve.**
The agent edited the file by hand and broke it — most often a reason with
`: ` in it and no quotes. PatchLens never overwrites such a file, so no reason
is lost. Ask the agent to fix it (`patchlens check` names the line) or to
write the reasons with `patchlens why`.

**You rejected a commit and the stage stays red.** That is right: your no
holds until you approve. When the agent has reworked it, the stage asks you
again — "reworked since you rejected it" — with Approve and Reject.

**The PR card is teal.** The pull request is open on the remote. Commits
pushed to its branch go into it; there is nothing to approve there any more.

**The agent says "no git repository found" (from `check`) or "no repository
found for this lens" (from `approved`).** The lens sits in an `.analysis`
folder above several repositories, and the lens does not list them. The agent
adds `repos: [first-repo, second-repo]` to the lens; `patchlens check` says
which folders it saw.

**The side panel says "No lenses yet".** PatchLens looks in `.analysis` in
each open folder and the folder above it. If your lenses are elsewhere, add the
folder under **Settings › Where lenses are found › Add a folder…**.

**A tile shows the wrong code.** The agent named the symbol in a way that
matches another block too. `patchlens check` prints the first and last line of
what it found; the agent fixes the name (a fuller path like `Cart.total`, or
`path:` instead of `dbt:` for a dbt model name used twice). How to name a symbol
in each language is in `skill/lens/references/symbols.md`.

**`patchlens init` says there is no `.analysis` folder.** Choose where lenses
go, once: `patchlens place repo` or `patchlens place beside`, or **PatchLens:
Choose Where New Lenses Go** in VS Code.
