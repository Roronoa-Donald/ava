import { readdir, readFile } from "node:fs/promises";
import type { ChatItem } from "@shared/types";
import { dataPath } from "./paths";

/**
 * Searching what the user and Ava said in past conversations (data/conversations).
 * Only the lines shown in the chat window are searched (what they said and what
 * she said), never her thinking, tool input or tool results: those hold file
 * contents and web pages. A plain scan, newest first, with a time limit, so it
 * stays quick as the folder grows. Nothing leaves the PC to search.
 */

const SEARCH_MS = 5_000;
const MAX_HITS = 8;
const SNIPPET = 260;
const MAX_DAY_CHARS = 6_000;

/** Lower case without accents, so "programare" finds "programarea" and "sa" finds "să". */
export const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** One exchange: what they said and what she answered (either may be missing). */
interface Exchange {
  at: string;
  his: string;
  hers: string;
}

const exchangesOf = (display: ChatItem[]): Exchange[] => {
  const out: Exchange[] = [];
  for (const item of display) {
    if (item.kind === "note") continue;
    if (item.kind === "user" || !out.length) out.push({ at: item.at, his: "", hers: "" });
    const ex = out[out.length - 1];
    if (item.kind === "user") ex.his = ex.his ? `${ex.his} ${item.text}` : item.text;
    else ex.hers = ex.hers ? `${ex.hers} ${item.text}` : item.text;
  }
  return out;
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A piece of `text` around the first query word it contains. */
const around = (text: string, words: string[]) => {
  const t = oneLine(text);
  if (t.length <= SNIPPET) return t;
  const f = fold(t);
  const found = words.map((w) => f.indexOf(w)).filter((i) => i >= 0);
  const start = found.length ? Math.max(0, Math.min(...found) - 70) : 0;
  return `${start > 0 ? "…" : ""}${t.slice(start, start + SNIPPET)}${start + SNIPPET < t.length ? "…" : ""}`;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

interface Options {
  query: string;
  from?: string;
  to?: string;
}

export const searchConversations = async ({ query, from, to }: Options): Promise<string> => {
  const words = [...new Set(fold(query).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2))];
  let files: string[];
  try {
    files = (await readdir(dataPath("conversations"))).filter((f) => f.endsWith(".json")).sort().reverse();
  } catch {
    return "No past conversations saved yet.";
  }
  // The newest file is the conversation going on now, which she already has.
  files = files.slice(1).filter((f) => (!from || f.slice(0, 10) >= from) && (!to || f.slice(0, 10) <= to));
  if (!files.length) return from || to ? "No past conversations in those dates." : "No past conversations saved yet.";

  // No words: what was said in those days, in order (for "what did we talk about on Tuesday?").
  if (!words.length) {
    if (!from && !to) return "Give me some words to look for, or a date.";
    const parts: string[] = [];
    let size = 0;
    for (const f of [...files].reverse()) {
      const display = await displayOf(f);
      for (const ex of exchangesOf(display)) {
        const line = `[${when(ex.at)}]${ex.his ? ` User: ${around(ex.his, [])}` : ""}${ex.hers ? ` | Ava: ${around(ex.hers, [])}` : ""}`;
        if (size + line.length > MAX_DAY_CHARS) {
          parts.push("(more that day, cut off; search for words to find a part)");
          return parts.join("\n");
        }
        parts.push(line);
        size += line.length;
      }
    }
    return parts.length ? parts.join("\n") : "Nothing was said in those dates.";
  }

  const began = Date.now();
  const full: string[] = [];
  const partial: { line: string; score: number }[] = [];
  let more = 0;
  let cut = false;
  for (const f of files) {
    if (Date.now() - began > SEARCH_MS) {
      cut = true;
      break;
    }
    const exchanges = exchangesOf(await displayOf(f)).reverse();
    for (const ex of exchanges) {
      const f2 = fold(`${ex.his} ${ex.hers}`);
      const score = words.filter((w) => f2.includes(w)).length;
      if (!score) continue;
      const line = `[${when(ex.at)}]${ex.his ? `\n  User: ${around(ex.his, words)}` : ""}${ex.hers ? `\n  Ava: ${around(ex.hers, words)}` : ""}`;
      if (score === words.length) {
        if (full.length < MAX_HITS) full.push(line);
        else more++;
      } else if (words.length > 1 && score * 2 >= words.length) partial.push({ line, score });
    }
  }
  const tail = [more ? `(${more} older matches not shown; add words or dates to narrow it.)` : "", cut ? "(Stopped after 5 s; older conversations not searched.)" : ""]
    .filter(Boolean)
    .join("\n");
  if (full.length) return [`Matches, newest first:`, ...full, tail].filter(Boolean).join("\n");
  if (partial.length) {
    const best = partial.sort((a, b) => b.score - a.score).slice(0, MAX_HITS);
    return [`Nothing had all the words; closest, newest first:`, ...best.map((p) => p.line), tail].filter(Boolean).join("\n");
  }
  return `Nothing in past conversations matched "${query}".${cut ? " (Stopped after 5 s.)" : ""}`;
};

const displayOf = async (file: string): Promise<ChatItem[]> => {
  try {
    const c = JSON.parse(await readFile(dataPath("conversations", file), "utf8")) as { display?: ChatItem[] };
    return Array.isArray(c.display) ? c.display : [];
  } catch {
    return [];
  }
};
