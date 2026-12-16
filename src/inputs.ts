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

/** One message of a comment's conversation (IDEAS 38): his or the agent's. */
export interface Message { by: "you" | "agent"; text: string; at: string }

export interface Input {
  id: string;
  at: string;
  /** Where in the timeline: the analysis (a proposed tile), pre-commit (a
   *  staged change, or the whole commit) or the PR draft. */
  phase: "plan" | "precommit" | "pr";
  /** The tile id or change id it is about, and its place in words. */
  target: string;
  where: string;
  /** For a comment on a selection of the PR text: the words he selected. */
  quote?: string;
  text: string;
  /** open: waits for the agent. seen: the agent read or answered it — his
   *  turn, or the agent's work. done: settled. His reply reopens it. */
  status: InputStatus;
  /** What was said after the comment, oldest first. */
  thread: Message[];
  /** The agent's last answer (kept for readers of the old shape). */
  reply?: string;
  /** When the agent marked it done: until the task's next commit the tab shows it open, then as history. */
  doneAt?: string;
  /** He pressed Resolve: settled on his side. The agent's `done` is the
   *  agent's word that it is acted on — only his Resolve closes the talk. */
  resolved?: boolean;
}

/** A line of inputs.jsonl: a new comment, or an update to one (status, a message). */
interface Line extends Partial<Omit<Input, "thread">> { id: string; add?: Message }

const FILE = "inputs.jsonl";

export async function readInputs(lensDir: string): Promise<Input[]> {
  let text = "";
  try { text = await fs.readFile(path.join(lensDir, FILE), "utf8"); } catch { return []; }
  const byId = new Map<string, Input>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let x: Line;
    try { x = JSON.parse(line) as Line; } catch { continue; }   // a torn line: skip
    if (!x || typeof x.id !== "string") continue;
    // Later lines for the same id are updates: the file is append-only, so
    // two writers (the tab and the agent) never rewrite each other.
    const { add, ...rest } = x;
    const was = byId.get(x.id);
    const cur = { ...was, ...rest, thread: [...(was?.thread ?? [])] } as Input;
    // The old shape: an update carrying `reply` is the agent's answer.
    if (rest.reply && rest.reply !== was?.reply && !add) cur.thread.push({ by: "agent", text: rest.reply, at: rest.doneAt ?? "" });
    if (add && typeof add.text === "string") {
      cur.thread.push(add);
      if (add.by === "agent") cur.reply = add.text;
    }
    byId.set(x.id, cur);
  }
  return [...byId.values()].filter((x) => typeof x.text === "string");
}

export async function addInput(lensDir: string, x: Omit<Input, "id" | "at" | "status" | "thread">): Promise<Input> {
  const input = { ...x, id: `c${Date.now().toString(36)}`, at: new Date().toISOString(), status: "open" as const };
  await fs.appendFile(path.join(lensDir, FILE), JSON.stringify(input) + "\n", "utf8");
  return { ...input, thread: [] };
}

async function append(lensDir: string, line: Line): Promise<boolean> {
  if (!(await readInputs(lensDir)).some((x) => x.id === line.id)) return false;
  await fs.appendFile(path.join(lensDir, FILE), JSON.stringify(line) + "\n", "utf8");
  return true;
}

/** The agent marks a comment seen or done, optionally answering it. */
export async function updateInput(lensDir: string, id: string, status: InputStatus, reply?: string): Promise<boolean> {
  const at = new Date().toISOString();
  return append(lensDir, { id, status, ...(reply ? { add: { by: "agent", text: reply, at } } : {}), ...(status === "done" ? { doneAt: at } : {}) });
}

/** His reply in the tab: the conversation goes on, and the comment is open
 *  again — the agent owes an answer (a reply to a done one reopens it). */
export async function replyInput(lensDir: string, id: string, text: string): Promise<boolean> {
  return append(lensDir, { id, status: "open", resolved: false, add: { by: "you", text, at: new Date().toISOString() } });
}

/** He settles it himself in the tab. */
export async function resolveInput(lensDir: string, id: string): Promise<boolean> {
  return append(lensDir, { id, status: "done", resolved: true, doneAt: new Date().toISOString() });
}

/** How many times he has spoken in each conversation — `wait` wakes when that grows. */
export function hisTurns(inputs: Input[]): Map<string, number> {
  return new Map(inputs.map((x) => [x.id, 1 + x.thread.filter((m) => m.by === "you").length]));
}
