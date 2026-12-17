# Read a lens

A lens is an agent's map of one task: the pieces of code that matter, in the
order it would explain them, each with a sentence on why it matters. Open one
from the PatchLens side panel; when an agent writes a new one, its tab opens by
itself.

![The lens of the tinyshop task: the extract on the right, the project tree on the left with touched files and functions coloured by group.](img/analysis.png)

## Top to bottom

- **The title and the timeline.** The task's id and title; under them a strip:
  **Analysis**, then a button per commit, then **Pre-commit**, **Before push**
  and **PR** when there is something there. The [Commits](commits.md) and
  [Approvals](approvals.md) pages explain the strip.
- **In short** — the extract: the task, what was found, the plan. Three short
  paragraphs, written last.
- **Groups**, each with a title and a sentence on why it matters. Each group
  has a colour; everything in it — its tiles and their places in the tree —
  carries that colour.
- **Tiles**: one per piece of code. The title, where it is (`tinyshop/pricing.py
  › line_price`), and the caption. A proposed change has a dashed border and a
  **PROPOSED** label.

## The lens in your language

The agent writes the lens's explanations — the extract, group titles and
summaries, captions, the reasons for proposed changes — in English unless you
ask otherwise. Each lens carries its own language (`lang:` in its file); what
you choose here is the default for **new** lenses. To choose it:

- in the PatchLens side panel, **Settings › Lens language**, or the
  **PatchLens: Lens language** setting in VS Code's settings;
- or in a terminal — the same value, which the agents read:

  ```bash
  git config --global patchlens.lang uk     # every new lens, in every repository
  git config patchlens.lang de              # only in this repository
  ```

- or tell your agent ("write my lenses in Ukrainian") in its instructions.

A lens already written keeps its language; ask the agent to switch it, and it
changes the `lang:` line and rewrites the prose.

What stays English whatever you choose: file paths, symbol and model names,
the code, and technical terms inside the sentences — *fan-out*,
*incremental*, *share layer*. That is on purpose: you should recognise the word
when a colleague says it. The reasons in **Pre-commit** and in each commit's
note follow your language too — they stay in `.analysis` and never go into
git. What leaves for other people stays English: the commit message, the PR
text (you approve it as that English text) and CONTEXT.md.

## A tile

| Button | What it does |
|---|---|
| **Code** | Shows the code of that function, class, CTE or block inside the tile. **Hide code** puts it away. The line above the code says which lines they are and how they were found ("found by parsing" when PatchLens found them itself, or the language server's name). |
| **Open in editor ↗** | Opens the file in a tab beside, scrolled to the block and highlighted. |
| **Where ⌖** | Finds the tile in the project tree. |
| **More** | On a tile with more to it (**More · 3 inside** when it holds tiles; **Less** closes it). Opens the details: a longer story, the proposed change as a diff with its reason, the tiles inside (methods of a class, CTEs of a model). |
| **Comment** | On a proposed tile: see [Comment for the agent](comments.md). |

![A tile opened to its code: line_price, lines 26–28 of tinyshop/pricing.py, highlighted; in the tree on the left, line_price is selected.](img/tile-code.png)

![Open in editor: pricing.py in a tab beside the lens, lines 26–28 highlighted.](img/open-in-editor.png)

## The project tree

**Where it lives**, on the left, is the project as folders and files, and inside
each file its classes, functions, CTEs. Everything the task touches is marked:
a dot in its group's colour, and `proposed` beside what the agent wants to
change. A folder carries the dots of everything inside it. Click a marked file
or function to jump to its tile (again, to the next tile about it); **↗** beside
an item opens it in the editor.

- **Only touched** hides everything the task does not touch.
- **Collapse files**, **Collapse folders**, **Collapse untouched** fold the tree.
- Drag the tree's right edge to make it wider or narrower; double-click it to
  put it back.
- **Tree text** makes the tree's text bigger or smaller; **Hide tree** gives the
  tiles the whole width.

## The bar above the tiles

- **Filter tiles…** keeps only the tiles whose title, caption or place contains
  what you type.
- **Expand all** / **Collapse all** open or close every tile's details; **Collapse all** also closes the groups and the code panes.
- **Tiles** sets how wide a tile is: wider tiles show more code without
  scrolling.
- **YAML** opens the lens file itself.

## dbt: the lineage graph

When the lens names dbt models (`dbt: stg_orders`), a **dbt lineage** graph
stands above the groups, as dbt's own docs draw it: upstream on the left, an
arrow to every model built from it. The arrows come from the `ref()`s in the
models on the lens and from the agent's links between them; a link's label
says what the agent wants you to notice ("read, not used"). Models the lens
does not name are not drawn — the graph is the task's, not the project's.

Hover a model to light up its arrows; click it to go to its tile. **Spacing**
pulls the columns apart. Drag a model to place it yourself; **Spread out** and
**Reset layout** work as in [the logical layout](commits.md), and the graph
stays as you left it.

![The dbt lineage graph of a made-up project after Spread out, the tree hidden: stg_orders, stg_payments and stg_refunds feed int_order_payments, the arrow from stg_refunds labelled "read, not used"; it feeds int_customer_orders and fct_orders; dim_customers sits lower, so the long arrow from fct_orders to customer_ltv passes above it.](img/lineage.png)
