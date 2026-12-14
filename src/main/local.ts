import type Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { profile } from "./profile";

/**
 * Ava's local brain: a model on the user's own GPU through Ollama, free and private.
 * The conversation is stored in the Anthropic message format either way, so you
 * can switch brains mid-conversation; this file translates it for Ollama on
 * each step and translates the answer back.
 */

const HOST = "http://127.0.0.1:11434";
/** Ollama from the profile, else the one on PATH; models in the profile's store, else Ollama's default. */
const OLLAMA_EXE = profile.ollamaExe || "ollama";
const OLLAMA_MODELS = profile.ollamaModels;
/** Her prompt (persona, abilities, memory, vault index) plus a conversation needs room. */
const NUM_CTX = 16384;

type Block = Anthropic.Beta.BetaContentBlockParam;
type Msg = Anthropic.Beta.BetaMessageParam;

interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> | string };
}
interface OllamaMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}

const alive = async () => {
  try {
    const r = await fetch(`${HOST}/api/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
};

/** Starts Ollama (hidden, models from the existing store) if it isn't running yet. */
export const ensureOllama = async () => {
  if (await alive()) return;
  if (/[\\/]/.test(OLLAMA_EXE) && !existsSync(OLLAMA_EXE)) throw new Error(`Ollama isn't installed at ${OLLAMA_EXE}.`);
  const child = spawn(OLLAMA_EXE, ["serve"], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    env: OLLAMA_MODELS ? { ...process.env, OLLAMA_MODELS } : process.env,
  });
  child.on("error", () => {}); // not installed: the wait below reports it
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await alive()) return;
  }
  throw new Error("Ollama didn't start within 20 seconds.");
};

const textOf = (content: Msg["content"] | undefined) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .map((b) => (b.type === "text" ? b.text : ""))
        .filter(Boolean)
        .join("\n");

const resultText = (b: Anthropic.Beta.BetaToolResultBlockParam) => {
  const c = b.content;
  const text = typeof c === "string" ? c : (c ?? []).map((p) => (p.type === "text" ? p.text : p.type === "image" ? "[a picture, which you can't see on this PC]" : "")).join("\n");
  return (b.is_error ? "ERROR: " : "") + text;
};

/** The stored conversation (Anthropic format) as Ollama messages. */
const toOllama = (system: string, messages: Msg[]): OllamaMessage[] => {
  const out: OllamaMessage[] = [{ role: "system", content: system }];
  const names = new Map<string, string>();
  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      const calls: OllamaToolCall[] = [];
      for (const b of m.content) {
        if (b.type === "tool_use") {
          names.set(b.id, b.name);
          calls.push({ function: { name: b.name, arguments: (b.input ?? {}) as Record<string, unknown> } });
        }
      }
      // Thinking and Anthropic's own web steps from an earlier Claude turn are left out.
      out.push({ role: "assistant", content: textOf(m.content), ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const b of m.content as Block[]) {
      if (b.type === "tool_result") out.push({ role: "tool", tool_name: names.get(b.tool_use_id) ?? "tool", content: resultText(b) });
    }
    const said = textOf(m.content);
    if (said) out.push({ role: "user", content: said });
  }
  return out;
};

let callCounter = 0;

/**
 * One step of the local model: streams text as it comes, returns the reply in
 * the same shape Claude's would have (text and tool_use blocks), so the rest of
 * the chat loop doesn't care which brain answered.
 */
export const localStep = async (opts: {
  model: string;
  system: string;
  messages: Msg[];
  tools: Anthropic.Beta.BetaTool[];
  signal: AbortSignal;
  onText(delta: string): void;
}): Promise<{ content: Block[]; stop_reason: "end_turn" | "tool_use" | "max_tokens" }> => {
  await ensureOllama();
  const res = await fetch(`${HOST}/api/chat`, {
    method: "POST",
    signal: opts.signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      messages: toOllama(opts.system, opts.messages),
      tools: opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
      stream: true,
      think: false,
      keep_alive: "30m",
      options: { num_ctx: NUM_CTX, temperature: 0.6 },
    }),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    if (res.status === 404 || /not found/i.test(body)) throw new Error(`The local model ${opts.model} isn't installed in Ollama.`);
    throw new Error(`The local model failed (${res.status}): ${body.slice(0, 200)}`);
  }
  let text = "";
  const calls: OllamaToolCall[] = [];
  let doneReason = "";
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const part = JSON.parse(line) as { message?: OllamaMessage; done?: boolean; done_reason?: string; error?: string };
      if (part.error) throw new Error(`The local model failed: ${part.error}`);
      const delta = part.message?.content ?? "";
      if (delta) {
        text += delta;
        opts.onText(delta);
      }
      if (part.message?.tool_calls?.length) calls.push(...part.message.tool_calls);
      if (part.done) doneReason = part.done_reason ?? "";
    }
  }
  const content: Block[] = [];
  if (text.trim()) content.push({ type: "text", text: text.trim() });
  for (const c of calls) {
    let input = c.function.arguments;
    if (typeof input === "string") {
      try {
        input = JSON.parse(input) as Record<string, unknown>;
      } catch {
        input = {};
      }
    }
    content.push({ type: "tool_use", id: `toolu_local_${Date.now().toString(36)}_${++callCounter}`, name: c.function.name, input });
  }
  if (!content.length) content.push({ type: "text", text: "…" });
  return { content, stop_reason: calls.length ? "tool_use" : doneReason === "length" ? "max_tokens" : "end_turn" };
};
