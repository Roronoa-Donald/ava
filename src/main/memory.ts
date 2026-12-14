import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dataPath } from "./paths";

/**
 * Ava's memory of the user: a plain Markdown file they can open and edit. She adds
 * lines with the remember tool and removes them with forget. A conversation
 * reads it once, when it starts, so a change shows up in her next conversation
 * (and in the current one through the tool call itself).
 */

const FILE = dataPath("memory.md");

const SEED = `# What Ava knows about you

Edit freely: one fact per line. Ava reads this at the start of every conversation.
`;

export const memoryFile = () => {
  if (!existsSync(FILE)) writeFileSync(FILE, SEED, "utf8");
  return FILE;
};

export const readMemory = () => readFileSync(memoryFile(), "utf8").trim();

const today = () => new Date().toLocaleDateString("en-CA");

export const remember = (fact: string) => {
  const clean = fact.replace(/\s+/g, " ").trim();
  if (!clean) return "Nothing to remember.";
  const text = readMemory();
  if (text.toLowerCase().includes(clean.toLowerCase())) return "Already in memory.";
  writeFileSync(memoryFile(), `${text}\n- ${clean} (${today()})\n`, "utf8");
  return `Remembered: ${clean}`;
};

/** Removes every fact line containing `match` (case-insensitive). */
export const forget = (match: string) => {
  const needle = match.trim().toLowerCase();
  if (needle.length < 3) return { removed: [] as string[], message: "Give me a few more words to match." };
  const lines = readMemory().split(/\r?\n/);
  const removed = lines.filter((l) => l.startsWith("- ") && l.toLowerCase().includes(needle));
  if (!removed.length) return { removed, message: "No fact matched that." };
  writeFileSync(memoryFile(), lines.filter((l) => !removed.includes(l)).join("\n") + "\n", "utf8");
  return { removed, message: `Forgot ${removed.length} fact${removed.length > 1 ? "s" : ""}.` };
};
