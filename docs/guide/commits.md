# Commits: what changed and why

Git knows *what* changed. After each commit the agent writes down *why*: one
sentence for the commit, and one for each function, class or CTE it changed.
PatchLens shows the two together.

## The timeline

Under the lens's title, a strip of buttons: **Analysis**, then one per commit
of the task, then **Pre-commit**, **Before push** and **PR**. A commit's button
says its short id and subject, and a mark: **✓** every change in it has its
reason, **!** some reasons are missing, **✗** the agent wrote no note for it
yet, **↑** it is already pushed. With more than three commits, the strip folds
the older ones into **Commits · N** and shows the last two. The commits of the
task are the ones on its branch since it left the main branch; **Before push**
appears once there is one. Work straight on the main branch has no branch to
go by: the lens says where the task starts (`git: [{ since: <sha> }]`) and,
once it is closed, where it ends (`until: <sha>`), so the next task's commits
do not show up in this one.

## A commit

Select a commit's button. On top: the commit's subject and its reason, and the
full commit message (fold it with **Commit message**). Below, the changes, by
file: one tile per function, class or CTE that was added (green **+**),
changed (yellow **~**) or removed (red **−**), with how many lines and the
agent's reason for it. A change made outside any function — imports, a
constant — is a tile for the file.

![The commit "SBX-1: name the discount on the receipt": its reason on top; tiles for discount_amount (added) in pricing.py, and receipt.py and render (changed) in receipt.py, each with a sentence. In the tree, added and changed are coloured.](img/commit.png)

In a commit view the tree's colours mean **added**, **changed** and
**removed**, not the analysis groups.

## The diff

**Diff** on a change opens it in a drawer at the bottom: the hunks of that
file that touch that function, with its reason above. Drag the drawer's top
edge to make it taller. **Show tile** goes back to the change; **×** closes the
drawer.

![The diff drawer under the Pre-commit view: apply_discount in tinyshop/pricing.py, one line replaced, a new function discount_rate added, the reason above.](img/diff-drawer.png)

## By file, or by what uses what

Two layouts, at the top right of every commit view:

- **A–Z · by file**: changes grouped by file, files in alphabetical order.
- **Logical · arrows**: changes in columns — what the others use on the left —
  with an arrow from each change to what it calls or reads, labelled. Read it
  left to right: the helper first, then what builds on it, then the test.
  **Spacing** pulls the columns apart; hover a change to light up its arrows.

**Your own layout.** Drag a card to move it; the arrows follow, and it stays
where you leave it — after reopening the lens or restarting VS Code too (it is
kept beside the lens, in `lens/layout.json`). **Spread out** rearranges the
cards for you: each column ordered so the arrows cross less, more room where
many arrows pass, cards moved out of the way of a long arrow — then you can
drag on from there. **Reset layout** goes back to the automatic one (it is
greyed out until something has moved). Both buttons are there when the
diagram has arrows; each diagram keeps its own layout. The arrows follow the
cards: each leaves and enters by the sides that face each other — right to
left, or top to bottom for cards stacked one above the other — so a moved card
never ties its arrows in loops, and no card can be dragged past the diagram's
left or top edge.

![The Pre-commit view in the logical layout, the tree hidden: Spread out, Reset layout and "drag a card to move it" above the diagram; discount_rate on the left, apply_discount in the middle with an arrow "uses" to it, the test on the right with an arrow "through Cart.total".](img/logical.png)

The arrows are what the agent wrote (`uses` on each change); a change with no
relation to the others stands below, under **Not related to the other
changes**.
