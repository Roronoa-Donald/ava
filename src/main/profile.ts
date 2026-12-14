import { existsSync, readFileSync } from "node:fs";
import { dataPath } from "./paths";

/**
 * Who Ava works for, and the personal parts of her setup: the owner's name,
 * folders she must never touch, folders she may read but not write, and where
 * the owner's own tools live. It all comes from a private file in the data
 * folder (data/profile.json, never committed), so the code itself stays generic.
 *
 * Fail closed: if the file exists but can't be read, or a build says a profile
 * is required (MAIN_VITE_AVA_PROFILE_REQUIRED=1 in a private .env.local) and it
 * is missing, Ava refuses every file, program and screen tool until it's fixed.
 */

export interface OffLimits {
  /** A folder she never reads, lists, writes or runs anything in. */
  path: string;
  /** Words that mark it in a command argument or a window title (a regular expression, case-insensitive). */
  words?: string;
  /** How she names it when she refuses, e.g. "your employer's work". */
  label?: string;
}

interface ProfileFile {
  ownerName?: string;
  offLimits?: OffLimits[];
  /** Folders she may read but never write. */
  readOnly?: string[];
  /** Folders whose top level is read-only too (files directly inside them). */
  readOnlyRoots?: string[];
  /** The folder of the owner's projects, for git status and the briefing. */
  projectsRoot?: string;
  /** A JSON ledger of the owner's own script tools ("skills"); see README. */
  skillsLedger?: string;
  /** The Python that runs a skill when the ledger names none. */
  skillsPython?: string;
  /** A Markdown index of the owner's notes, put in her prompt. */
  notesIndex?: string;
  /** Where Claude Code jobs start, and the folder it may also use. */
  claudeCodeDir?: string;
  ollamaExe?: string;
  ollamaModels?: string;
}

const FILE = dataPath("profile.json");
const REQUIRED = import.meta.env.MAIN_VITE_AVA_PROFILE_REQUIRED === "1";

const load = (): { profile: ProfileFile; error?: string } => {
  if (!existsSync(FILE)) return REQUIRED ? { profile: {}, error: `my profile (${FILE}) is missing` } : { profile: {} };
  try {
    const parsed = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    const p = parsed as ProfileFile;
    for (const o of p.offLimits ?? []) {
      if (!o || typeof o.path !== "string" || !o.path.trim()) throw new Error("an offLimits entry has no path");
      if (o.words) new RegExp(o.words, "i");
    }
    return { profile: p };
  } catch (e) {
    return { profile: {}, error: `my profile (${FILE}) can't be read: ${(e as Error).message}` };
  }
};

const { profile: P, error } = load();

/** Set when the profile is broken or missing where required: then nothing on the PC is touched. */
export const profileError = error;

const str = (v: unknown, fallback = "") => (typeof v === "string" && v.trim() ? v.trim() : fallback);
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);

export const profile = {
  /** The owner's first name, or "" when not set. */
  ownerName: str(P.ownerName),
  offLimits: (P.offLimits ?? []).map((o) => ({ path: o.path, words: o.words ? new RegExp(o.words, "i") : undefined, label: str(o.label, "a folder that's off limits") })),
  readOnly: list(P.readOnly),
  readOnlyRoots: list(P.readOnlyRoots),
  projectsRoot: str(P.projectsRoot),
  skillsLedger: str(P.skillsLedger),
  skillsPython: str(P.skillsPython, "python"),
  notesIndex: str(P.notesIndex),
  claudeCodeDir: str(P.claudeCodeDir),
  ollamaExe: str(P.ollamaExe),
  ollamaModels: str(P.ollamaModels),
};

/** The off-limits area a piece of text (an argument, a window title) points at, if any. */
export const offLimitsIn = (text: string) => profile.offLimits.find((o) => o.words?.test(text) || text.toLowerCase().includes(o.path.toLowerCase()));

/** Extra, private text from the data folder: profile.md for her prompt, claude-code.md for Claude Code jobs. */
export const profilePrompt = (file = "profile.md") => {
  try {
    return readFileSync(dataPath(file), "utf8").trim();
  } catch {
    return "";
  }
};

/** Her character: a private data/persona.md if there is one, else the bundled PERSONA.md. */
export const personaOverride = () => {
  try {
    return readFileSync(dataPath("persona.md"), "utf8").trim();
  } catch {
    return "";
  }
};
