import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dataPath } from "./paths";
import { settings } from "./settings";

/**
 * Reminders and timers: data/reminders.json, her own file. A small clock checks
 * every few seconds; when one is due, index.ts makes her come forward, say it
 * and show a Windows notification. Ones that came due while the PC was off are
 * said once when she starts, marked as missed.
 */

export type Repeat = "daily" | "weekdays" | "weekly";

export interface Reminder {
  id: string;
  /** When it is due, ISO time. */
  at: string;
  text: string;
  repeat?: Repeat;
  /** A timer ("10 minutes") rather than a reminder at a clock time. */
  timer?: boolean;
  /** Said even inside quiet hours (short timers, or they asked for it at night). */
  loud?: boolean;
  created: string;
}

const FILE = dataPath("reminders.json");
const CHECK_MS = 5_000;

const load = (): Reminder[] => {
  try {
    const list = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as Reminder[]) : [];
    return Array.isArray(list) ? list.filter((r) => r && typeof r.text === "string" && !Number.isNaN(Date.parse(r.at))) : [];
  } catch {
    return [];
  }
};

const save = (list: Reminder[]) => {
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(list, null, 1), "utf8");
  renameSync(tmp, FILE);
};

/** The next time a repeating reminder is due, after `after`. */
const nextAt = (r: Reminder, after: Date) => {
  const d = new Date(r.at);
  const step = r.repeat === "weekly" ? 7 : 1;
  while (d <= after || (r.repeat === "weekdays" && (d.getDay() === 0 || d.getDay() === 6))) d.setDate(d.getDate() + step);
  return d;
};

/** "17:30 today", "09:00 Friday 5 Dec": how she says when. */
export const whenText = (at: Date, now = new Date()) => {
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `${time} today`;
  if (days === 1) return `${time} tomorrow`;
  return `${time} ${at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}`;
};

const minuteOfDay = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Quiet hours as "23:00-08:00", or null when they're off (same start and end). */
export const quietHours = () => (settings.quietStart() === settings.quietEnd() ? null : `${settings.quietStart()}-${settings.quietEnd()}`);

/** Whether this moment falls inside their quiet hours (they may run past midnight). */
export const inQuietHours = (d: Date) => {
  const start = minuteOfDay(settings.quietStart());
  const end = minuteOfDay(settings.quietEnd());
  if (start === end) return false;
  const m = d.getHours() * 60 + d.getMinutes();
  return start < end ? m >= start && m < end : m >= start || m < end;
};

/** When the quiet hours around this moment end. */
export const quietEndAfter = (d: Date) => {
  const end = minuteOfDay(settings.quietEnd());
  const out = new Date(d);
  out.setHours(Math.floor(end / 60), end % 60, 0, 0);
  if (out <= d) out.setDate(out.getDate() + 1);
  return out;
};

export const addReminder = (text: string, at: Date, opts: { repeat?: Repeat; timer?: boolean; loud?: boolean } = {}) => {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 300);
  const r: Reminder = { id: randomUUID().slice(0, 8), at: at.toISOString(), text: clean, created: new Date().toISOString(), ...opts };
  save([...load(), r]);
  return r;
};

export const listReminders = () => load().sort((a, b) => a.at.localeCompare(b.at));

/** Cancels every reminder whose text contains the words (or whose id matches). */
export const cancelReminders = (match: string) => {
  const needle = match.trim().toLowerCase();
  if (!needle) return [];
  const list = load();
  const gone = list.filter((r) => r.id === needle || r.text.toLowerCase().includes(needle));
  if (gone.length) save(list.filter((r) => !gone.includes(r)));
  return gone;
};

/**
 * Takes the due ones off the list (repeating ones move to their next time).
 * During quiet hours only the loud ones are due; the rest wait for the end.
 */
const takeDue = (now: Date) => {
  const list = load();
  const quiet = inQuietHours(now);
  const due = list.filter((r) => new Date(r.at) <= now && (!quiet || r.loud));
  if (!due.length) return [];
  save(list.flatMap((r) => (!due.includes(r) ? [r] : r.repeat ? [{ ...r, at: nextAt(r, now).toISOString() }] : [])));
  return due;
};

let clock: NodeJS.Timeout | null = null;

/**
 * Starts the clock. `missed`: it came due while she wasn't running. `late`: she
 * was running but it's said more than a minute late (held through quiet hours,
 * or the PC slept).
 */
export const startReminders = (onDue: (r: Reminder, missed: boolean, late: boolean) => void) => {
  if (clock) return;
  const overAMinute = (r: Reminder) => Date.now() - Date.parse(r.at) > 60_000;
  for (const r of takeDue(new Date())) onDue(r, overAMinute(r), false);
  clock = setInterval(() => {
    for (const r of takeDue(new Date())) onDue(r, false, overAMinute(r));
  }, CHECK_MS);
};

export const stopReminders = () => {
  if (clock) clearInterval(clock);
  clock = null;
};
