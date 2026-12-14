import { Notification } from "electron";
import type { HealthId, HealthIssue } from "@shared/types";

/**
 * What isn't working, or is slow, right now. Each part of Ava reports here as it
 * is used (no polling of paid APIs); an issue clears itself when that part works
 * again. The widget, tray, menu and main window show the list; something
 * breaking also raises a Windows notification (at most once per 10 minutes each).
 *
 * The thresholds below are first guesses, not measured on their PC.
 */

const issues = new Map<HealthId, HealthIssue>();
const listeners = new Set<() => void>();
const lastToast = new Map<HealthId, number>();
const TOAST_EVERY_MS = 10 * 60_000;

export const healthIssues = (): HealthIssue[] => [...issues.values()].sort((a, b) => (a.level === b.level ? a.since.localeCompare(b.since) : a.level === "down" ? -1 : 1));

export const onHealthChanged = (fn: () => void) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

const toast = (id: HealthId, text: string) => {
  const now = Date.now();
  if (now - (lastToast.get(id) ?? 0) < TOAST_EVERY_MS) return;
  lastToast.set(id, now);
  if (Notification.isSupported()) new Notification({ title: "Ava: something isn't working", body: text }).show();
};

/** Something is broken ("down") or slow. Repeating the same report changes nothing. */
export const problem = (id: HealthId, level: HealthIssue["level"], text: string) => {
  const prev = issues.get(id);
  if (prev && prev.level === level && prev.text === text) return;
  issues.set(id, { id, level, text, since: prev?.since ?? new Date().toISOString() });
  changed();
  if (level === "down" && prev?.level !== "down") toast(id, text);
};

/** That part works again. */
export const healthy = (id: HealthId) => {
  if (issues.delete(id)) changed();
};

/** Clears a "slow" report but leaves a "down" one for a real success to clear. */
export const notSlow = (id: HealthId) => {
  if (issues.get(id)?.level === "slow") healthy(id);
};

/**
 * Main-process responsiveness: a one-second timer that fires very late means
 * she was stuck. The warning clears after 30 quiet seconds. Gaps over a minute
 * are the PC sleeping, not lag.
 */
export const watchLag = () => {
  let expected = Date.now() + 1000;
  let lastLag = 0;
  setInterval(() => {
    const now = Date.now();
    const late = now - expected;
    expected = now + 1000;
    if (late > 750 && late < 60_000) {
      lastLag = now;
      problem("lag", "slow", `I froze for ${(late / 1000).toFixed(1)} s. The PC may be busy.`);
    } else if (lastLag && now - lastLag > 30_000) {
      lastLag = 0;
      healthy("lag");
    }
  }, 1000).unref?.();
};
