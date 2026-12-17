# dbt on a lens

How to draw a dbt task on a lens. Understanding the models is the analysis's
job (codebase search, `dbt_lineage` when the codebase MCP is available, the
repo's own dbt skills). This page only says how to draw what was found.

## What the tab draws

When two or more models on the lens are related, the tab shows a **dbt
lineage** graph above the groups: one card per model, upstream on the left,
arrows towards the models built from it. A click on a card goes to the
model's tile. He can drag the cards, Spread them out or Reset them; that
layout is his, kept in `lens/layout.json` under the key `lineage` (the card
ids are the model names).

## Which models to include

The chain the reader must follow: from where the data comes in to the model
the user sees — usually staging → intermediate → mart. Find the chain with
`dbt_lineage`, or by reading the `ref()`s.

- **Include every model in the middle of the chain.** An arrow is drawn only
  between two models that are both on the lens. Skip a middle model and the
  chain falls apart into two pieces with no arrow between them.
- **Skip models beside the chain** (a dimension joined only for a name). They
  are not drawn, and no arrow is lost.
- **About ten models at most.** For a longer chain, show the part the task is
  about, and say in the extract what was left out.

## Tiles

- **Each model has a tile of its own:** `dbt: <model name>`, the name as in
  `ref('<model name>')`, with no `symbol`. The graph card takes this tile's
  title, and a click on the card goes to it.
- **CTEs are child tiles** of the model's tile: the same `dbt:`, plus
  `symbol: <cte name>`. A model with only CTE tiles still gets a card, but it
  is titled after a CTE.
- **A macro** gets a tile only when the task's logic is in it, as
  `path: <its file>` + `symbol: <macro name>`. Not `dbt:` — that looks up
  file names, not macro names. A macro is never a card in the graph.
- **A seed** can be a card: `dbt: <seed name>` (its `.csv`). Arrows go from it
  to the models that `ref()` it.
- **A source** (`source('raw', 'orders')`) is never a card. When it matters,
  give it a tile with `path:` to its `sources.yml` and `symbol: <source name>`.

## Where the arrows come from

Only between models that are both on the lens:

- **`ref()`** in a model's file → an arrow with no label.
- **Your `links:`** from one model's tile to another's → an arrow with your
  label. Add one when that relation is the point of the task ("read, not
  used", "joins on the wrong key"). When the file also has the `ref()`, it is
  still one arrow, with your label.

## A model name used twice

`dbt:` finds a model by its **file name** anywhere under the base folder
(build folders such as `target` and `dbt_packages` are skipped). If two models
have the same file name — a copy in a package folder and one in the main
project, say — the lens shows the first in alphabetical order of their paths,
and `check` warns:

    dbt 'orders' is the name of 2 models: pkg/models/orders.sql, shop/models/orders.sql — the lens shows pkg/models/orders.sql; write 'path:' with the one you mean

Then replace `dbt:` with `path: <the exact file>` on every tile of that model
(CTE tiles too). When no model has the name, `dbt:` falls back to a seed or any
other `.sql` / `.py` file with it — even a DAG file; `check` prints the file
it found: read it. A `.sql` or `.py` file under a `models` folder counts as a
model for the graph; its name is the file name.

## Check before telling him

`patchlens check <task folder>` prints the graph as the tab will draw it: the
columns, upstream first, then every arrow. Read it and confirm:

- staging is left of the marts;
- nothing you meant to connect is listed under "not connected";
- each link you wrote between models shows as an arrow with its label.
