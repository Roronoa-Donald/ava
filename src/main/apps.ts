import { spawn } from "node:child_process";
import { run } from "./exec";
import { fold } from "./recall";

/**
 * Opening their apps by voice ("open Spotify"). Only apps in their Start menu,
 * as Windows lists them (Get-StartApps: normal programs and Store apps alike),
 * started the way the Start menu starts them, with no arguments. Uninstallers
 * and setup entries are left out. Opening an app changes nothing, so no card.
 */

interface StartApp {
  Name: string;
  AppID: string;
}

const NOT_APPS = /uninstall|unins\d*|setup|installer|repair|read ?me|release notes|license|documentation|website|help$/i;
const CACHE_MS = 10 * 60_000;
let cache: { at: number; apps: StartApp[] } | null = null;

export const startApps = async (): Promise<StartApp[]> => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.apps;
  const script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress";
  const r = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeoutMs: 20_000 });
  if (r.code !== 0) throw new Error(`Windows didn't list the apps: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
  const parsed = JSON.parse(r.stdout.trim() || "[]") as StartApp | StartApp[];
  const apps = (Array.isArray(parsed) ? parsed : [parsed]).filter((a) => a?.Name && a?.AppID && !NOT_APPS.test(a.Name) && !NOT_APPS.test(a.AppID));
  cache = { at: Date.now(), apps };
  return apps;
};

const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** How well an app name fits what they said: 0 (not at all) to 100 (exactly). */
const FILLER = new Set(["the", "app", "a", "my", "please", "program"]);
/** Whole words only: "photoshop" must not match "Photos". */
const score = (query: string, name: string) => {
  const qw = words(query).filter((w) => !FILLER.has(w));
  const nw = words(name);
  if (!qw.length) return 0;
  const q = ` ${qw.join(" ")} `;
  const n = ` ${nw.join(" ")} `;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  if (n.includes(q)) return 70;
  return qw.every((w) => nw.includes(w)) ? 60 : 0;
};

/** The best match for what they said, or the closest names when nothing fits. */
export const findApp = async (query: string): Promise<{ app?: StartApp; others: string[] }> => {
  const ranked = (await startApps())
    .map((a) => ({ a, s: score(query, a.Name) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s || x.a.Name.length - y.a.Name.length);
  if (ranked.length) return { app: ranked[0].a, others: ranked.slice(1, 5).map((x) => x.a.Name) };
  const qw = words(query).filter((w) => w.length > 2 && !FILLER.has(w));
  const near = (await startApps()).filter((a) => words(a.Name).some((w) => w.length > 2 && qw.some((q) => w.startsWith(q) || q.startsWith(w))));
  return { others: near.slice(0, 8).map((a) => a.Name) };
};

/** Starts it exactly as the Start menu would. */
export const openApp = (app: StartApp) => {
  const child = spawn("explorer.exe", [`shell:AppsFolder\\${app.AppID}`], { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {
    /* explorer always exists; nothing to report */
  });
  child.unref();
};
