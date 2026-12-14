import type Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { ChatItem } from "@shared/types";
import { dataPath } from "./paths";
import { buildSystemPrompt } from "./prompt";
import { toolDefinitions } from "./tools";

/**
 * One conversation per day (or until the user starts a new one). Each is a JSON
 * file in data/conversations holding exactly what was sent to Claude: the
 * frozen system prompt, the tool set's fingerprint and every message as it
 * came back, thinking blocks included. History is only ever appended to.
 */

export interface Conversation {
  id: string;
  day: string;
  created: string;
  system: string;
  toolsHash: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  display: ChatItem[];
}

const dir = () => dataPath("conversations");
const fileOf = (id: string) => dataPath("conversations", `${id}.json`);
const today = () => new Date().toLocaleDateString("en-CA");

export const toolsHash = () => createHash("sha256").update(JSON.stringify(toolDefinitions())).digest("hex").slice(0, 16);

export const saveConversation = (c: Conversation) => {
  const tmp = `${fileOf(c.id)}.tmp`;
  writeFileSync(tmp, JSON.stringify(c), "utf8");
  renameSync(tmp, fileOf(c.id));
};

let current: Conversation | null = null;

/** Today's conversation, if there is one that can be continued. */
export const currentConversation = (): Conversation | null => {
  if (current && current.day === today() && current.toolsHash === toolsHash()) return current;
  current = null;
  if (!existsSync(dir())) return null;
  const latest = readdirSync(dir()).filter((f) => f.endsWith(".json")).sort().pop();
  if (!latest) return null;
  try {
    const c = JSON.parse(readFileSync(dataPath("conversations", latest), "utf8")) as Conversation;
    if (c.day === today() && c.toolsHash === toolsHash()) current = c;
  } catch {
    /* unreadable file: start fresh */
  }
  return current;
};

export const startConversation = (): Conversation => {
  const now = new Date();
  const stamp = `${today()}_${now.toTimeString().slice(0, 8).replace(/:/g, "")}`;
  current = { id: stamp, day: today(), created: now.toISOString(), system: buildSystemPrompt(now), toolsHash: toolsHash(), messages: [], display: [] };
  saveConversation(current);
  return current;
};

/** Starts a fresh, empty conversation (with her latest memory). */
export const endConversation = () => {
  startConversation();
};
