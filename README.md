# PatchLens for Agents

**PatchLens** shows what an AI coding agent did on one task, in a VS Code tab:
what it read, what it found, what it proposes, and then what each commit
changed and why. And it keeps the agent from committing, pushing or opening a
pull request until you have looked and pressed **Approve**.

![The lens of a small task in VS Code: the extract on the right, the code the task touches as coloured tiles in groups, and on the left the project tree with every touched file and function marked in its group's colour. Above, the task's timeline: Analysis, two commits, Pre-commit, Before push, PR.](docs/guide/img/analysis.png)

It exists because its author works on codebases too big to hold in his head (many
repositories, dbt models, Kotlin DSLs), and reads an agent's analysis far
better as a map than as pages of prose. The agent already knows where
everything is; PatchLens makes it draw that, and lets you check each piece
against the code with one click.

**New here? Read [the guide](https://nedcrest.github.io/patchlens4agents/)** ([source](docs/guide/README.md)). It covers installing,
reading a lens, what an agent does with it, your comments, and the commit,
push and PR approvals. (With [mdBook](https://rust-lang.github.io/mdBook/)
installed, `mdbook serve docs/guide` shows it as a book.)

## How it works

1. **The agent writes a lens**: a YAML file in `.analysis/<TASK-ID>-<slug>/lens/`
   beside your repositories, while it reads the code. Each tile names a piece of
   code by file and symbol (`pricing.py` › `line_price`, a SQL CTE, a dbt model,
   a Kotlin DSL block) and says in a sentence why it matters to the task.
2. **PatchLens draws it**: groups in the order the agent would explain them, the
   code behind a toggle, a project tree with everything the task touches
   marked, a dbt lineage graph when the task is about dbt models.
3. **You talk to the agent in the lens**: comment on a proposed change, a
   staged one, the whole commit, or words you select in the PR text. The agent
   answers under your comment; you reply until it is settled, then press
   **Resolve**. The whole conversation stays with the task.
4. **Before every commit, push and pull request the agent stops**, and the tab
   shows what it is about to do, each change with the reason for it. You press
   **Approve** — or **Reject** with a reason, and the agent reworks it. Only
   your approval lets `patchlens approved` say yes. It holds for exactly what
   you saw: stage one more line, or rewrite one reason, and it is stale.

PatchLens is a viewer, not a code scanner: it shows what the agent found and
never searches or indexes your code itself.

**In your language.** Pick a language under **Lens language** in the side
panel's settings (or `git config --global patchlens.lang uk`), and the agent
writes the lens's explanations in Ukrainian, or any language you name. Paths,
names, code and technical terms stay English, so you still recognise them in
your colleagues' code.
[More](docs/guide/analysis.md#the-lens-in-your-language).

## What's in this repository

- **The VS Code extension** (`src/`, `media/`): the lens tab, the side panel, the
  approvals.
- **The `patchlens` CLI** (`src/cli.ts`): what an agent runs — `status` (where
  the task stands, and the next command), `init`, `check`, `precommit`, `why`,
  `note-commit`, `wait`, `approved`, `pr-draft`, `pr-opened` and more;
  `--json` where an agent reads the answer.
- **The agent skill** (`skill/lens/`): the instructions an agent (Claude Code,
  or any agent that reads a skill file) follows to write a lens and to stop at
  every approval.
- **The lens format** (`schema/lens.schema.json`).

## Install

1. Install **PatchLens for Agents** from the Extensions view: search
   "PatchLens". VS Code takes it from the Visual Studio Marketplace; Cursor,
   VSCodium and Windsurf from Open VSX.
2. On first run it offers to install the agent's half — the `patchlens`
   command (in `~/.local/bin`) and the skill (in `~/.claude/skills/lens`, where
   Claude Code reads skills). Later: **PatchLens: Install the patchlens Command
   and the Skill** in the command palette. Both follow every update of the
   extension. Node.js 20 or newer must be on your PATH.

From source, for working on PatchLens itself:

```bash
npm install
npm run install-local     # builds the extension and the CLI, installs the extension, checks both are one build
mkdir -p ~/.local/bin ~/.claude/skills
ln -s "$PWD/dist/patchlens.js" ~/.local/bin/patchlens   # the CLI for agents (~/.local/bin on PATH)
ln -s "$PWD/skill/lens" ~/.claude/skills/lens            # the skill, for Claude Code
```

Built and used on Linux; macOS and Windows are untested. Details, and what to
do when there is no `.analysis` folder yet: [Install and first
run](docs/guide/install.md).

## Status

Used daily by its author since early December 2026; a preview (0.x).
Symbols are found without a language server in Python, SQL / Jinja / dbt,
Kotlin and other brace languages, Rust, YAML, TOML, HTML templates and
Markdown; where VS Code has a language server, it is asked first.

**Built with AI.** PatchLens was built by one person working with Claude: he
decided, designed and tested it on his own tasks; Claude planned and wrote the
code, the tests and these docs, and audited its own work. Every commit of
PatchLens itself went through PatchLens's own approvals.

## Licence

MIT OR Apache-2.0, at your option (`LICENSE-MIT`, `LICENSE-APACHE`).
