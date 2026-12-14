# If something goes wrong

**A yellow strip says a newer PatchLens is installed.** PatchLens was
reinstalled and this window still runs the old build. Select **Reload
Window**; until then **Approve** refuses. See [After an
update](install.md#after-an-update).

**Instead of Approve commit, a warning says "What is staged is not what the
agent described".** Something was staged after the agent wrote its reasons, or
something is staged in another repository of the task. Ask the agent to run
`patchlens precommit` again; it describes the rest, and you look again.

**The agent says the approval is "stale" or "outdated".** Something changed
after you approved — a line staged, a commit made, the PR text edited. Open
the stage in the timeline, look at what is there now, and approve again.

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
