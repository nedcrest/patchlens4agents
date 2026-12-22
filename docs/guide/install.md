# Install and first run

PatchLens has three parts: the **VS Code extension** you look at, the
**`patchlens` command** an agent runs, and the **skill** — the instructions
an agent follows. The extension carries the other two.

## Install

You need Node.js 20 or newer on your PATH (the `patchlens` command runs on it)
and git.

1. In VS Code's Extensions view, search **PatchLens** and install **PatchLens
   for Agents**. VS Code installs it from the Visual Studio Marketplace;
   Cursor, VSCodium and Windsurf from Open VSX.
2. The first time it runs it asks: *install the `patchlens` command and the
   lens skill, so your agent can write lenses?* **Install** puts:
   - `~/.local/bin/patchlens` — a small script that runs the CLI inside the
     installed extension;
   - `~/.claude/skills/lens` — the skill, where Claude Code reads skills.

   **Not now** — run **PatchLens: Install the patchlens Command and the
   Skill** from the command palette whenever you like.
3. If it says `~/.local/bin is not on PATH`, add it in your shell profile
   (`export PATH="$HOME/.local/bin:$PATH"`) and open a new terminal. Then:

```bash
patchlens --version
```

Both follow the extension: after an update, the next VS Code start points
`patchlens` at the new version and refreshes the skill. An approval records
the build of the tab that gave it, so the command and the tab must be one
build — this keeps them so. A `patchlens` or a skill that the extension did
not write (yours, or a link into a checkout) is never replaced; the command
says so and leaves it.

Another agent: point it at `~/.claude/skills/lens/SKILL.md` — it is plain
Markdown, and everything it asks for is a `patchlens` command.

Built and used on Linux. On macOS it should work the same; on Windows the
command is installed as `patchlens.cmd`, untested.

## From source

For working on PatchLens itself. You also need VS Code's `code` command on
your PATH (in VS Code: **Shell Command: Install 'code' command in PATH** on
macOS; on Linux and Windows the installer adds it).

```bash
git clone https://github.com/nedcrest/patchlens4agents.git
cd patchlens4agents
npm install
npm run install-local
```

`install-local` packages the extension, installs it into VS Code, and checks
that the extension and the `patchlens` command (`dist/patchlens.js`) carry the
same build id. Run it again after every change, then reload the VS Code
window.

`install-local` looks for the installed extension in `~/.vscode/extensions`.
With VS Code Insiders, VSCodium, or a custom extensions folder it says "build
mismatch … not found at …" although the install worked: point it at your
folder with `VSCODE_EXTENSIONS=~/.vscode-insiders/extensions npm run
install-local` (or `~/.vscode-oss/extensions` for VSCodium).

Then link the command and the skill to the checkout, so they follow your
builds (the extension's install command leaves these links alone):

```bash
mkdir -p ~/.local/bin ~/.claude/skills        # ~/.local/bin must be on your PATH
ln -s "$PWD/dist/patchlens.js" ~/.local/bin/patchlens
ln -s "$PWD/skill/lens" ~/.claude/skills/lens
patchlens --version
```

## Where lenses live

A lens is a file in `.analysis/<TASK-ID>-<slug>/lens/` — the task's id, such as
a ticket key (`SBX-1`), and a short name (`receipt-adds-up`) — **beside the code it
maps**: the paths in it start at the folder that holds `.analysis`. That gives
two sensible places:

- **In each repository** — `<repository>/.analysis`. PatchLens adds it to
  `.git/info/exclude`, so git never sees it and a lens is never committed with
  the code.
- **One folder above the repositories** — `~/src/.analysis` above
  `~/src/billing` and `~/src/reports`. One place for tasks that span several
  repositories.

The first time VS Code opens with PatchLens and finds no `.analysis` anywhere,
it asks which you want. **Esc** decides later. To change it afterwards, run
**PatchLens: Choose Where New Lenses Go** from the command palette, or
`patchlens place repo` / `patchlens place beside` in a terminal.

The picture is the command's list; on first run the same list says "(Esc:
decide later)" in its title.

![The question in VS Code's command palette: "Where should agents put new lenses?", with two choices — "In each repository (hidden from git)" and "One folder above the repositories", each with a line saying where .analysis goes.](img/place.png)

An `.analysis` folder that already exists, up from where the agent works,
always wins: if you keep notes in `~/src/.analysis` already, nothing changes.

## Your first lens

Ask your agent for one when it starts on a task — in Claude Code, "/lens" or
"draw a lens of this task". It writes the lens as it reads the code, and its
tab opens by itself. From there: [Read a lens](analysis.md).

## The side panel

The PatchLens icon in VS Code's activity bar opens the list of lenses found in
the open folders and the folder above each. **Settings** under it:

| Setting | What it does |
|---|---|
| **Where lenses are found** | Extra folders to look in, besides the open folders and their parents. **Add a folder…** adds one. |
| **Open a new lens by itself** | When an agent writes a new lens, its tab opens at once. On by default. |
| **Lens language** | The language the agent writes the lens's explanations in: English (the default), Українська, Deutsch, Français, Español, Polski, Português, Italiano, or any code under **Other…**. Kept in `git config --global patchlens.lang`, so agents in any terminal see it too. [More](analysis.md#the-lens-in-your-language). |
| **Lens format (JSON schema)** | Opens the schema a lens is checked against. |
| **All settings…** | PatchLens's settings in VS Code's settings editor. |

`patchlens.maxSnippetLines` (in **All settings…**) is the longest code fragment
shown inside a tile; the rest is behind **Open in editor**.

## After an update

From the Marketplace or Open VSX, VS Code updates PatchLens by itself and asks
to restart extensions or reload the window. Until then the window, and the
`patchlens` command with it, keep running the old version together — the
command points at the extension folder the window loaded. On the next start
both move to the new version at once.

From source, `npm run install-local` replaces the files on disk, but the open
window keeps running the old build until it reloads. PatchLens notices within a
few seconds: a yellow strip across every lens tab, and a notification, both
with **Reload Window**. Until you reload, **Approve** refuses — an approval
from the old build might not match what the new `patchlens` command checks.

![A lens tab with a yellow strip across the top: "A newer PatchLens is installed (5f2c9e1d7a); this window still runs 60d778240d. Approve after reloading", with a Reload Window button.](img/skew.png)
