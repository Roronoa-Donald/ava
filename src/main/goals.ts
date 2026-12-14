import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dataPath } from "./paths";
import { fold } from "./recall";

/**
 * the user's goals: a Markdown file they can open and edit (data/goals.md). Each
 * goal is a "## Title" section with a few "- Key: value" lines and a dated
 * log of progress. Ava reads the open goals at the start of every
 * conversation, notices when one is due a check-in, and keeps the log.
 * Lines she doesn't know are kept as they are.
 */

const FILE = dataPath("goals.md");
const HEADER = `# Goals

Edit freely. Ava reads the open goals at the start of every conversation.
Status is active, done or dropped. Check in is daily, weekly, monthly or none.
`;

export type CheckIn = "daily" | "weekly" | "monthly" | "none";
const CHECK_IN_DAYS: Record<CheckIn, number> = { daily: 1, weekly: 7, monthly: 30, none: Infinity };
const KEYS = ["Status", "Target", "Why", "Next step", "Check in"] as const;

interface Goal {
  title: string;
  fields: Map<string, string>;
  log: string[];
  /** Anything else they wrote in the section, kept as is. */
  extra: string[];
}

const today = () => new Date().toLocaleDateString("en-CA");

const read = (): { head: string; goals: Goal[] } => {
  if (!existsSync(FILE)) writeFileSync(FILE, HEADER, "utf8");
  const [head, ...sections] = readFileSync(FILE, "utf8").replace(/\r\n/g, "\n").split(/^## /m);
  const goals = sections.map((s): Goal => {
    const [title, ...lines] = s.split("\n");
    const g: Goal = { title: title.trim(), fields: new Map(), log: [], extra: [] };
    let inLog = false;
    for (const line of lines) {
      const field = line.match(/^- ([A-Za-z ]+):\s*(.*)$/);
      const entry = line.match(/^\s+- (\d{4}-\d{2}-\d{2}.*)$/);
      if (field && field[1].trim().toLowerCase() === "log") inLog = true;
      else if (inLog && entry) g.log.push(entry[1].trim());
      else if (field) {
        inLog = false;
        g.fields.set(field[1].trim(), field[2].trim());
      } else if (line.trim()) g.extra.push(line);
    }
    return g;
  });
  return { head, goals };
};

const write = (head: string, goals: Goal[]) => {
  const section = (g: Goal) => {
    const known = KEYS.filter((k) => g.fields.get(k)).map((k) => `- ${k}: ${g.fields.get(k)}`);
    const other = [...g.fields].filter(([k, v]) => !(KEYS as readonly string[]).includes(k) && v).map(([k, v]) => `- ${k}: ${v}`);
    const log = g.log.length ? ["- Log:", ...g.log.map((l) => `  - ${l}`)] : [];
    return [`## ${g.title}`, ...known, ...other, ...log, ...g.extra].join("\n");
  };
  writeFileSync(FILE, `${head.trimEnd()}\n\n${goals.map(section).join("\n\n")}\n`, "utf8");
};

const status = (g: Goal) => (g.fields.get("Status") || "active").toLowerCase();
const isOpen = (g: Goal) => status(g) === "active";
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** The goal whose title contains `match`, or a message saying why there isn't exactly one. */
const find = (goals: Goal[], match: string, openOnly: boolean): Goal | string => {
  const needle = fold(clean(match));
  if (needle.length < 3) return "Give me a few words from the goal's title.";
  const pool = goals.filter((g) => !openOnly || isOpen(g));
  const exact = pool.filter((g) => fold(g.title) === needle);
  if (exact.length === 1) return exact[0];
  const hits = pool.filter((g) => fold(g.title).includes(needle) || needle.includes(fold(g.title)));
  if (hits.length === 1) return hits[0];
  if (!hits.length) return `No ${openOnly ? "open " : ""}goal matched "${match}". Open goals: ${pool.map((g) => g.title).join("; ") || "none"}.`;
  return `More than one goal matched: ${hits.map((g) => g.title).join("; ")}. Use more of the title.`;
};

/** The date of the latest log line, or undefined. */
const lastUpdate = (g: Goal) => g.log.map((l) => l.slice(0, 10)).sort().pop();
const daysSince = (day: string) => Math.floor((Date.parse(today()) - Date.parse(day)) / 86_400_000);

const checkInDue = (g: Goal) => {
  const every = CHECK_IN_DAYS[(g.fields.get("Check in") || "weekly").toLowerCase() as CheckIn] ?? 7;
  const last = lastUpdate(g);
  return Number.isFinite(every) && (!last || daysSince(last) >= every);
};

export interface GoalInput {
  title: string;
  why?: string;
  target?: string;
  nextStep?: string;
  checkIn?: CheckIn;
}

export const setGoal = (input: GoalInput) => {
  const title = clean(input.title);
  if (!title) return "A goal needs a title.";
  const { head, goals } = read();
  // Only the same title updates a goal; a near match would overwrite the wrong one.
  const g = goals.find((g) => fold(g.title) === fold(title));
  const fields: [string, string | undefined][] = [
    ["Target", input.target],
    ["Why", input.why && clean(input.why)],
    ["Next step", input.nextStep && clean(input.nextStep)],
    ["Check in", input.checkIn],
  ];
  if (g) {
    for (const [k, v] of fields) if (v) g.fields.set(k, v);
    if (!isOpen(g)) {
      g.fields.set("Status", "active");
      g.log.push(`${today()}: Picked up again.`);
    }
    write(head, goals);
    return `Updated the goal "${g.title}".`;
  }
  const fresh: Goal = { title, fields: new Map([["Status", "active"]]), log: [`${today()}: Set the goal.`], extra: [] };
  fresh.fields.set("Check in", "weekly");
  for (const [k, v] of fields) if (v) fresh.fields.set(k, v);
  write(head, [...goals, fresh]);
  return `New goal: "${title}".`;
};

export const logProgress = (match: string, note: string, nextStep?: string) => {
  const { head, goals } = read();
  const g = find(goals, match, true);
  if (typeof g === "string") return g;
  const text = clean(note);
  if (text) g.log.push(`${today()}: ${text}`);
  if (nextStep && clean(nextStep)) g.fields.set("Next step", clean(nextStep));
  write(head, goals);
  return `Logged on "${g.title}"${text ? `: ${text}` : ""}${nextStep ? ` Next step: ${clean(nextStep)}.` : ""}`;
};

export const finishGoal = (match: string, outcome: "done" | "dropped", note?: string) => {
  const { head, goals } = read();
  const g = find(goals, match, true);
  if (typeof g === "string") return g;
  g.fields.set("Status", outcome);
  g.fields.delete("Next step");
  g.log.push(`${today()}: ${outcome === "done" ? "Done" : "Dropped"}.${note && clean(note) ? ` ${clean(note)}` : ""}`);
  write(head, goals);
  return `${outcome === "done" ? "Marked done" : "Dropped"}: "${g.title}".`;
};

const describe = (g: Goal, recent: number) => {
  const f = (k: string) => g.fields.get(k);
  const last = lastUpdate(g);
  return [
    `## ${g.title}${isOpen(g) ? "" : ` (${status(g)})`}`,
    f("Why") && `Why: ${f("Why")}`,
    f("Target") && `Target: ${f("Target")}`,
    f("Next step") && `Next step: ${f("Next step")}`,
    `Check in: ${f("Check in") || "weekly"}; last update ${last ? `${last} (${daysSince(last)} days ago)` : "never"}${isOpen(g) && checkInDue(g) ? ". DUE A CHECK-IN." : "."}`,
    ...g.log.slice(-recent).map((l) => `- ${l}`),
  ]
    .filter(Boolean)
    .join("\n");
};

/** For the list_goals tool. */
export const listGoals = (includeFinished: boolean) => {
  const { goals } = read();
  const shown = goals.filter((g) => includeFinished || isOpen(g));
  if (!shown.length) return includeFinished ? "No goals yet." : "No open goals.";
  return shown.map((g) => describe(g, 8)).join("\n\n");
};

/** Open goals for the system prompt, read once when a conversation starts. */
export const goalsForPrompt = () => {
  const open = read().goals.filter(isOpen);
  return open.length ? open.map((g) => describe(g, 3)).join("\n\n") : "No open goals yet.";
};

/** One line per open goal, for the daily briefing. */
export const goalsForBriefing = () =>
  read()
    .goals.filter(isOpen)
    .map((g) => `- ${g.title}${g.fields.get("Target") ? ` (target ${g.fields.get("Target")})` : ""}${g.fields.get("Next step") ? `; next: ${g.fields.get("Next step")}` : ""}${checkInDue(g) ? "; due a check-in" : ""}`);
