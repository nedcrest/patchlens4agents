// His comments to the agent, inside the lens (IDEAS 25, decided 2026-12-10):
// one channel, lens/inputs.jsonl; a comment is "about this place" — a
// proposed tile or a pre-commit change — the console stays "do this now".
// The tab appends; the agent reads open ones (patchlens inputs), answers and
// marks them. Works with an agent in any terminal: it is just a file.
//
// No `vscode` import: shared by the CLI and the extension.

import * as fs from "node:fs/promises";
import * as path from "node:path";

export type InputStatus = "open" | "seen" | "done";

export interface Input {
  id: string;
  at: string;
  /** Where in the timeline: the analysis (a proposed tile) or pre-commit (a staged change). */
  phase: "plan" | "precommit";
  /** The tile id or change id it is about, and its place in words. */
  target: string;
  where: string;
  text: string;
  status: InputStatus;
  reply?: string;
  /** When the agent marked it done: until the task's next commit the tab shows it open, then as history. */
  doneAt?: string;
}

const FILE = "inputs.jsonl";

export async function readInputs(lensDir: string): Promise<Input[]> {
  let text = "";
  try { text = await fs.readFile(path.join(lensDir, FILE), "utf8"); } catch { return []; }
  const byId = new Map<string, Input>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const x = JSON.parse(line) as Input;
      // Later lines for the same id are updates (status, reply): the file is
      // append-only, so two writers never rewrite each other.
      if (x && typeof x.id === "string") byId.set(x.id, { ...byId.get(x.id), ...x } as Input);
    } catch { /* a torn line: skip */ }
  }
  return [...byId.values()];
}

export async function addInput(lensDir: string, x: Omit<Input, "id" | "at" | "status">): Promise<Input> {
  const input: Input = { ...x, id: `c${Date.now().toString(36)}`, at: new Date().toISOString(), status: "open" };
  await fs.appendFile(path.join(lensDir, FILE), JSON.stringify(input) + "\n", "utf8");
  return input;
}

/** Mark a comment seen or done, with the agent's reply — as an appended update. */
export async function updateInput(lensDir: string, id: string, status: InputStatus, reply?: string): Promise<boolean> {
  if (!(await readInputs(lensDir)).some((x) => x.id === id)) return false;
  const upd: Partial<Input> = { id, status, ...(reply ? { reply } : {}), ...(status === "done" ? { doneAt: new Date().toISOString() } : {}) };
  await fs.appendFile(path.join(lensDir, FILE), JSON.stringify(upd) + "\n", "utf8");
  return true;
}
