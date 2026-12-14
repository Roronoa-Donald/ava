import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dataPath } from "./paths";
import { settings } from "./settings";

/**
 * Open tasks are "- [ ]" lines in Markdown files: Ava's own list
 * (data/tasks.md) plus any files the user adds in Settings (e.g. Obsidian notes).
 * Ava only ever writes to her own list.
 */

const OWN = dataPath("tasks.md");
const ensureOwn = () => {
  if (!existsSync(OWN)) writeFileSync(OWN, "# Ava's task list\n\n", "utf8");
  return OWN;
};

const DUE = /(?:📅|due:?)\s*(\d{4}-\d{2}-\d{2})/i;

export interface OpenTask {
  text: string;
  file: string;
  due?: string;
}

export const openTasks = (): { tasks: OpenTask[]; missing: string[] } => {
  const files = [ensureOwn(), ...settings.tasksFiles()];
  const tasks: OpenTask[] = [];
  const missing: string[] = [];
  for (const file of files) {
    if (!existsSync(file)) {
      missing.push(file);
      continue;
    }
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*[-*] \[ \] (.+)$/);
      if (!m) continue;
      const due = m[1].match(DUE)?.[1];
      tasks.push({ text: m[1].replace(DUE, "").trim(), file, due });
    }
  }
  tasks.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { tasks, missing };
};

export const addTask = (text: string, due?: string) => {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "Nothing to add.";
  const body = readFileSync(ensureOwn(), "utf8").replace(/\s*$/, "\n");
  writeFileSync(OWN, `${body}- [ ] ${clean}${due ? ` 📅 ${due}` : ""}\n`, "utf8");
  return `Added to the task list: ${clean}${due ? ` (due ${due})` : ""}`;
};

export const completeTask = (match: string) => {
  const needle = match.trim().toLowerCase();
  const lines = readFileSync(ensureOwn(), "utf8").split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*[-*] \[ \] /.test(l) && l.toLowerCase().includes(needle));
  if (i < 0) return "No open task on my list matched that. (I only tick off tasks on my own list.)";
  lines[i] = lines[i].replace("[ ]", "[x]");
  writeFileSync(OWN, lines.join("\n"), "utf8");
  return `Ticked off: ${lines[i].replace(/^\s*[-*] \[x\] /, "").replace(DUE, "").trim()}`;
};
