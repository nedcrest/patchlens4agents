# PatchLens for Agents

A lens on one task: what an agent read, what it proposes, and (soon) what each
commit changed and why — drawn as tiles in a VS Code tab. Each tile names code
by path and symbol and opens it: inline, behind a toggle, or in the editor,
scrolled and highlighted.

An agent writes the lens as JSON into `.analysis/<TASK-ID>-<slug>/lens/` beside
the repositories it works on; the extension finds it and draws it. The format is
`schema/lens.schema.json`.

Early work. Python, SQL / dbt / Jinja, Kotlin and YAML are resolved without a
language server; anything with one is resolved through it.
