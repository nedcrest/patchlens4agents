# Naming a symbol so it resolves

In VS Code the language server is asked first; `patchlens check` and files
without a server use PatchLens's own parsing, described here. Both pick the
shallowest block of that name (a top-level function over a method of the same
name), so what `check` resolves is what the tab shows — except where a
language server sees the file differently; then the tab names which it used.

| language | symbol | resolves to |
|---|---|---|
| Python | `Loader`, `Loader.login`, `TIMEOUT` | class / def by indentation, decorators included (also ones over several lines); module or class attributes at the body's own level (not a method's locals, not a keyword argument, nothing inside a docstring); a triple-quoted constant whole |
| Kotlin, TS, Java… | `Exporter.export`; an extension `fun String.clean()` inside `Exporter` is `Exporter.clean`; `const compute = () => …`; `$fetch` | declaration to its closing brace; bodiless classes and `fun f() = …` to the end of the expression. A call (`return compute(2);`) is never taken for the declaration |
| Kotlin DSL | `symbol: '"weekly_sales"."orders"'` — in YAML, single quotes around the whole; or `weekly_sales.orders` | a block by its label: `report("weekly_sales") { table("orders") { … } }`. Quoted means "a label": it wins over a `val orders` of the same name |
| Rust | `Clip`, `Clip.new`, `Clip.fmt`, `audio.duck`, `MAX`, `clamp` | items (fn, struct, enum, trait, mod, const, static, type, `macro_rules!`) with their `#[…]` attributes; `Type.method` is searched in every `impl` of the type, trait impls included; the type itself wins over its impls; lifetimes, char literals, raw strings and nested comments are understood |
| SQL | `cleaned` | the CTE `cleaned as ( … )`, by its parentheses |
| Jinja / dbt macros | `cents` | `{% macro cents(…) %}` … `{% endmacro %}` (also test, snapshot, materialization) |
| HTML / Jinja templates | `content`, `row` | `{% block content %}` … `{% endblock %}`, `{% macro row %}` … in `.html`, `.j2`, `.jinja` |
| Markdown (plans, docs) | `"3."`, `"3. Architecture"`, `"3.1 Seeds"` | a section by its heading's text or its start, to the next heading of the same or a higher level; quote it in YAML |
| dbt model | `dbt: stg_orders` (+ `symbol:` a CTE) | the model's file, found by name under the base folder |
| YAML (dbt schema) | `stg_orders`, `stg_orders.columns.id`, `models` | a `- name:` item or a key, by indentation |
| TOML / INI | `repos`, `repos.entries`, `storage.data_dir` | a table with its sub-tables; every `[[x]]` block; a key |
| anything else | — | use `range` |

Dotted names resolve each part inside the block of the part before, so
`Loader.login` will not match a top-level `login`.

`check` prints the first and last line of each block. Read them: a symbol can
resolve to a block you did not mean (a DSL label used twice, a TOML table whose
sub-tables are not next to it — `[a]`, `[b]`, `[a.c]`: `a` stops before `[b]`;
a Markdown prefix `"3."` takes the first heading starting with it, so `## 3.1`
above `## 3.` wins — write the heading's full text then).
