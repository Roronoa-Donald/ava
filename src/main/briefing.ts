import ical, { type VEvent } from "node-ical";
import type { Briefing, BriefingEvent } from "@shared/types";
import { goalsForBriefing } from "./goals";
import { allProjectStatus } from "./projects";
import { secrets } from "./settings";
import { openTasks } from "./tasks";

/**
 * The daily briefing: calendar (private iCal addresses), open tasks and what's
 * open in their projects. Everything is read-only.
 */

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const text = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "val" in v ? String((v as { val: unknown }).val) : "");

/**
 * An all-day date as UTC midnight of that calendar date. node-ical hands them over
 * as local midnight, which in Romania (UTC+2) is the evening before in UTC: without
 * this, tomorrow's all-day events showed up today.
 */
const asUtcDate = (d: Date) => {
  const utcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
  const [y, m, day] = utcMidnight ? [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()] : [d.getFullYear(), d.getMonth(), d.getDate()];
  return new Date(Date.UTC(y, m, day)).toISOString();
};

const loadCalendar = async (url: string, from: Date, to: Date): Promise<{ events: BriefingEvent[]; name?: string }> => {
  const res = await fetch(url.replace(/^webcal:/i, "https:"), { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`calendar answered ${res.status}`);
  const data = ical.sync.parseICS(await res.text());
  const name = text((data.vcalendar as { "WR-CALNAME"?: unknown } | undefined)?.["WR-CALNAME"]) || undefined;
  const events: BriefingEvent[] = [];
  for (const item of Object.values(data)) {
    if (!item || item.type !== "VEVENT") continue;
    const ev = item as VEvent;
    if (ev.status === "CANCELLED") continue;
    for (const inst of ical.expandRecurringEvent(ev, { from, to, expandOngoing: true })) {
      const at = (d: Date | undefined) => (!d ? undefined : inst.isFullDay ? asUtcDate(new Date(d)) : new Date(d).toISOString());
      events.push({
        start: at(inst.start)!,
        end: at(inst.end),
        allDay: inst.isFullDay,
        title: text(inst.summary) || "(no title)",
        location: text(ev.location) || undefined,
        calendar: name,
      });
    }
  }
  return { events, name };
};

/** All-day events carry a date at UTC midnight: compare them by calendar date. */
const onDay = (e: BriefingEvent, day: Date) => {
  const next = addDays(day, 1);
  if (e.allDay) {
    const s = e.start.slice(0, 10);
    const end = (e.end ?? e.start).slice(0, 10);
    const d = day.toLocaleDateString("en-CA");
    return s <= d && (d < end || s === end);
  }
  const s = new Date(e.start);
  const end = e.end ? new Date(e.end) : s;
  return s < next && end > day;
};

/** Every connected calendar's events between two local dates (the end day included). */
export const calendarEvents = async (from: Date, toInclusive: Date) => {
  const urls = secrets.calendarUrls();
  if (!urls.length) return { events: [] as BriefingEvent[], note: "No calendar is connected yet. Add a private iCal address in Settings → Calendar." };
  const start = startOfDay(from);
  const end = addDays(startOfDay(toInclusive), 1);
  const results = await Promise.allSettled(urls.map((u) => loadCalendar(u, start, end)));
  const events: BriefingEvent[] = [];
  const failed: string[] = [];
  results.forEach((r, i) => (r.status === "fulfilled" ? events.push(...r.value.events) : failed.push(`calendar ${i + 1}: ${r.reason instanceof Error ? r.reason.message : "failed"}`)));
  const inRange = events.filter((e) => {
    for (let d = start; d < end; d = addDays(d, 1)) if (onDay(e, d)) return true;
    return false;
  });
  inRange.sort((a, b) => a.start.localeCompare(b.start) || Number(b.allDay) - Number(a.allDay));
  return { events: inRange, note: failed.length ? `Couldn't read ${failed.join("; ")}.` : undefined };
};

/** One line per event, grouped by day, for Claude to talk from. */
export const eventsAsText = (events: BriefingEvent[], from: Date, toInclusive: Date) => {
  const lines: string[] = [];
  for (let d = startOfDay(from); d <= startOfDay(toInclusive); d = addDays(d, 1)) {
    const day = events.filter((e) => onDay(e, d));
    const label = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    lines.push(`${label}:`);
    if (!day.length) lines.push("- nothing");
    for (const e of day) {
      const time = e.allDay
        ? "all day"
        : `${new Date(e.start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}${e.end ? `–${new Date(e.end).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}`;
      lines.push(`- ${time} ${e.title}${e.location ? ` @ ${e.location}` : ""}${e.calendar ? ` [${e.calendar}]` : ""}`);
    }
  }
  return lines.join("\n");
};

export const buildBriefing = async (): Promise<Briefing> => {
  const now = new Date();
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const urls = secrets.calendarUrls();

  const [calendars, projects] = await Promise.all([
    Promise.allSettled(urls.map((u) => loadCalendar(u, today, addDays(today, 2)))),
    allProjectStatus(),
  ]);

  const all: BriefingEvent[] = [];
  const failed: string[] = [];
  calendars.forEach((c, i) => (c.status === "fulfilled" ? all.push(...c.value.events) : failed.push(`calendar ${i + 1}: ${c.reason instanceof Error ? c.reason.message : "failed"}`)));
  all.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));

  const { tasks, missing } = openTasks();
  return {
    generatedAt: now.toISOString(),
    today: all.filter((e) => onDay(e, today)),
    tomorrow: all.filter((e) => onDay(e, tomorrow)),
    calendarNote: !urls.length ? "No calendar connected yet (add its private iCal address in Settings)." : failed.length ? `Couldn't read ${failed.join("; ")}.` : undefined,
    tasks,
    tasksNote: missing.length ? `Task file not found: ${missing.join(", ")}` : undefined,
    projects: projects.filter((p) => !p.note),
  };
};

/** A compact text version for Claude to talk from. */
export const briefingAsText = (b: Briefing) => {
  const time = (e: BriefingEvent) =>
    e.allDay ? "all day" : new Date(e.start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const evs = (list: BriefingEvent[]) =>
    list.length ? list.map((e) => `- ${time(e)} ${e.title}${e.location ? ` @ ${e.location}` : ""}`).join("\n") : "- nothing";
  const open = b.projects.filter((p) => p.changed > 0);
  return [
    `Briefing generated ${new Date(b.generatedAt).toLocaleString("en-GB")}.`,
    `TODAY:\n${evs(b.today)}`,
    `TOMORROW:\n${evs(b.tomorrow)}`,
    b.calendarNote ? `Calendar note: ${b.calendarNote}` : "",
    `OPEN TASKS (${b.tasks.length}):\n${b.tasks.slice(0, 25).map((t) => `- ${t.text}${t.due ? ` (due ${t.due})` : ""}`).join("\n") || "- none"}`,
    b.tasksNote ?? "",
    `GOALS:\n${goalsForBriefing().join("\n") || "- none set"}`,
    `PROJECTS WITH UNCOMMITTED WORK (${open.length} of ${b.projects.length}):\n${
      open.map((p) => `- ${p.name} [${p.branch}] ${p.changed} changed; last commit ${p.lastCommitAge ?? "?"}: ${p.lastCommit ?? ""}`).join("\n") || "- none"
    }`,
  ]
    .filter(Boolean)
    .join("\n\n");
};
