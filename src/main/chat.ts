import Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import type { ApprovalRequest, ChatEvent, ChatItem } from "@shared/types";
import { type Conversation, currentConversation, saveConversation, startConversation } from "./conversation";
import { healthy, problem } from "./health";
import { localStep } from "./local";
import { LOCAL_BRAIN_NOTE, sentAt } from "./prompt";
import { onSettingsChanged, secrets, settings } from "./settings";
import { runTool, toolDefinitions, toolLabel } from "./tools";

/**
 * Ava's thinking loop, run locally so her tools can reach the PC:
 * stream a reply from Claude, run any tools it asks for (with the user's approval
 * where needed), send the results back, repeat until she's done.
 */

const MODEL = "claude-opus-5-5";
const MAX_STEPS = 24;
/**
 * How hard she thinks. Spoken turns are mostly quick (a task, a fact, a reminder),
 * and every second of thinking is a second of silence, so they think less.
 * Typed turns keep medium. data/voice-timings.log shows what this buys.
 */
const EFFORT = { spoken: "low", typed: "medium" } as const;

/**
 * The web, through Claude's own tools (run by Anthropic, read-only, no approval):
 * search with citations, and reading a page or PDF found that way or given by them.
 * "direct" keeps the search itself plain (no code-execution filtering step).
 */
const WEB_TOOLS: Anthropic.Beta.BetaToolUnion[] = [
  {
    type: "web_search_20260318",
    name: "web_search",
    max_uses: 5,
    allowed_callers: ["direct"],
    user_location: { type: "approximate", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  },
  { type: "web_fetch_20260318", name: "web_fetch", max_uses: 5, allowed_callers: ["direct"] },
];
const webLabel = (block: Anthropic.Beta.BetaServerToolUseBlock) => {
  const input = (block.input ?? {}) as { query?: string; url?: string };
  if (block.name === "web_search") return input.query ? `Searching the web: ${input.query}` : "Searching the web";
  if (block.name === "web_fetch") return input.url ? `Reading ${input.url.replace(/^https?:\/\//, "").slice(0, 60)}` : "Reading a web page";
  return block.name;
};

let client: Anthropic | null = null;
onSettingsChanged(() => (client = null));
/**
 * Uses the key saved in Settings. Without one, the SDK's own credential lookup
 * runs (ANTHROPIC_API_KEY, or a profile from `ant auth login` on this Windows
 * account), so a sign-in through the ant CLI works too.
 */
const getClient = () => {
  if (client) return client;
  const apiKey = secrets.anthropicKey();
  try {
    client = apiKey ? new Anthropic({ apiKey, maxRetries: 2 }) : new Anthropic({ maxRetries: 2 });
  } catch {
    client = null;
  }
  return client;
};

let running: AbortController | null = null;
/** Server-side compaction of long conversations; switched off if the API rejects it. */
let compaction = true;
const pendingApprovals = new Map<string, (ok: boolean) => void>();

export const answerApproval = (id: string, ok: boolean) => {
  pendingApprovals.get(id)?.(ok);
  pendingApprovals.delete(id);
};

export const stopChat = () => {
  running?.abort();
  for (const [id, resolve] of pendingApprovals) {
    resolve(false);
    pendingApprovals.delete(id);
  }
};

export const chatHistory = (): ChatItem[] => currentConversation()?.display ?? [];

/**
 * A tool step that never got its result (she was closed or restarted while it
 * ran) would make Claude refuse every later message of the conversation. Answer
 * each such call with an error result, in the message right after it.
 */
const closeUnfinishedSteps = (messages: Anthropic.Beta.BetaMessageParam[]) => {
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    const ids = m.content.flatMap((b) => (b.type === "tool_use" ? [b.id] : []));
    if (!ids.length) continue;
    const next = messages[i + 1];
    const answered = new Set(
      next && next.role === "user" && typeof next.content !== "string" ? next.content.flatMap((b) => (b.type === "tool_result" ? [b.tool_use_id] : [])) : [],
    );
    const missing: Anthropic.Beta.BetaToolResultBlockParam[] = ids
      .filter((id) => !answered.has(id))
      .map((id) => ({ type: "tool_result", tool_use_id: id, is_error: true, content: "This step never finished: Ava was closed or restarted while it ran." }));
    if (!missing.length) continue;
    if (next && next.role === "user") next.content = [...missing, ...(typeof next.content === "string" ? [{ type: "text" as const, text: next.content }] : next.content)];
    else messages.splice(i + 1, 0, { role: "user", content: missing });
  }
};

const friendlyError = (err: unknown, local = false) => {
  if (local) {
    const msg = err instanceof Error ? err.message : String(err);
    return /fetch failed|ECONNREFUSED/i.test(msg) ? "I can't reach my local model (Ollama). Is it running?" : msg;
  }
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
    return secrets.anthropicKey() ? "My Anthropic key isn't working. Check it in Settings." : "I'm not connected to Claude yet. Add your Anthropic API key in Settings.";
  if (err instanceof Anthropic.RateLimitError) return "I've hit the rate limit. Give me a minute.";
  if (err instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "I can't reach Claude. Is the internet connection up?";
  if (err instanceof Anthropic.APIError) return `Claude had a problem (${err.status ?? "?"}). Try again in a moment.`;
  if (!secrets.anthropicKey()) return "I'm not connected to Claude yet. Add your Anthropic API key in Settings.";
  return err instanceof Error ? err.message : String(err);
};

export const sendChat = async (text: string, emit: (e: ChatEvent) => void, opts: { spoken?: boolean } = {}) => {
  const words = text.trim();
  if (!words) return;
  if (running) return emit({ type: "error", message: "I'm still answering. Stop me first, or wait a moment." });
  // Local brain (their GPU, free) by default; the Claude API (paid credits) only when chosen in Settings.
  const local = settings.brain() === "local";
  const api = local ? null : getClient();
  if (!local && !api) {
    problem("claude", "down", "No Anthropic key yet: add it in Settings.");
    return emit({ type: "error", message: "Add your Anthropic API key in Settings and I can talk." });
  }

  const conv: Conversation = currentConversation() ?? startConversation();
  closeUnfinishedSteps(conv.messages);
  const now = new Date();
  const at = now.toISOString();
  const said: Anthropic.Beta.BetaTextBlockParam = { type: "text", text: `${sentAt(now)}\n${words}` };
  // After a turn that failed, the conversation already ends with their message: add to it.
  const last = conv.messages.at(-1);
  if (last?.role === "user") last.content = [...(typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content), said];
  else conv.messages.push({ role: "user", content: [said] });
  conv.display.push({ kind: "user", text: words, at });
  saveConversation(conv);

  const controller = new AbortController();
  running = controller;
  const note = (t: string, tone?: "info" | "warn" | "error") => {
    conv.display.push({ kind: "note", text: t, at: new Date().toISOString(), tone });
    emit({ type: "note", text: t, tone });
  };
  const toolEmit = (e: ChatEvent) => {
    if (e.type === "note") return note(e.text, e.tone);
    if (e.type === "briefing") conv.display.push({ kind: "note", text: "Briefing card shown.", at: new Date().toISOString() });
    emit(e);
  };

  emit({ type: "turn-start" });
  const turnText: string[] = [];
  let lastStepText = "";
  /** Claude's answer started slowly this turn: keep the warning up after the turn ends. */
  let slow = false;

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      if (turnText.length) emit({ type: "text-break" });
      const askedAt = Date.now();
      let message: Anthropic.Beta.BetaMessage;
      if (local) {
        const r = await localStep({
          model: settings.localModel(),
          system: conv.system + LOCAL_BRAIN_NOTE,
          messages: conv.messages,
          tools: toolDefinitions(),
          signal: controller.signal,
          onText: (delta) => emit({ type: "text", delta }),
        });
        const took = (Date.now() - askedAt) / 1000;
        if (took > 30) {
          slow = true;
          problem("claude", "slow", `The local model took ${took.toFixed(0)} s.`);
        }
        // Same shape as Claude's reply (text and tool_use blocks), so the steps below don't care which brain answered.
        message = r as unknown as Anthropic.Beta.BetaMessage;
      } else {
      const stream = api!.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: 32000,
          betas: compaction ? ["server-side-fallback-2026-07-01", "compact-2026-01-12"] : ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: opts.spoken ? EFFORT.spoken : EFFORT.typed },
          ...(compaction ? { context_management: { edits: [{ type: "compact_20260112" as const }] } } : {}),
          cache_control: { type: "ephemeral" },
          system: [{ type: "text", text: conv.system, cache_control: { type: "ephemeral" } }],
          tools: [...toolDefinitions(), ...WEB_TOOLS],
          messages: conv.messages,
        },
        { signal: controller.signal },
      );
      let streamed = false;
      // How long Claude takes to start answering (before any thinking or text).
      let started = false;
      stream.on("streamEvent", () => {
        if (started) return;
        started = true;
        const s = (Date.now() - askedAt) / 1000;
        if (s > 8) {
          slow = true;
          problem("claude", "slow", `Claude took ${s.toFixed(0)} s to start answering.`);
        }
      });
      stream.on("text", (delta) => {
        streamed = true;
        emit({ type: "text", delta });
      });
      // Web searches and page reads run on Anthropic's side; show them like her other steps.
      const webSteps = new Map<string, string>();
      stream.on("contentBlock", (block) => {
        if (block.type === "server_tool_use") {
          webSteps.set(block.id, webLabel(block));
          emit({ type: "tool", id: block.id, label: webSteps.get(block.id)!, status: "running" });
        } else if (block.type === "web_search_tool_result" || block.type === "web_fetch_tool_result") {
          const failed = !Array.isArray(block.content) && /error/.test((block.content as { type?: string })?.type ?? "");
          emit({ type: "tool", id: block.tool_use_id, label: webSteps.get(block.tool_use_id) ?? "Web", status: failed ? "error" : "done" });
        }
      });
      try {
        message = await stream.finalMessage();
      } catch (err) {
        // Long chats are compacted server-side. If the API refuses that setting,
        // carry on without it rather than stop talking.
        if (compaction && !streamed && err instanceof Anthropic.BadRequestError && /compact|context_management/i.test(err.message)) {
          console.warn("Ava: compaction rejected, continuing without it:", err.message);
          compaction = false;
          step--;
          continue;
        }
        throw err;
      }
      }

      conv.messages.push({ role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
      // Text on both sides of a web step is two paragraphs, not one run-on line.
      lastStepText = message.content
        .reduce((text, b, i, all) => (b.type !== "text" ? text : text + (text && all[i - 1]?.type !== "text" ? "\n\n" : "") + b.text), "")
        .trim();
      if (lastStepText) turnText.push(lastStepText);
      saveConversation(conv);

      if (message.stop_reason === "refusal") {
        note("Claude declined to continue this one.", "warn");
        break;
      }
      if (message.stop_reason === "pause_turn") continue;

      const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (!calls.length) break;
      if (message.stop_reason === "max_tokens") {
        // A tool call cut off mid-input must not run; answer it as an error so history stays valid.
        conv.messages.push({
          role: "user",
          content: calls.map((c) => ({ type: "tool_result" as const, tool_use_id: c.id, is_error: true, content: "Your tool input was cut off (max_tokens). Try a smaller step." })),
        });
        saveConversation(conv);
        continue;
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        if (controller.signal.aborted) {
          results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: "The user stopped this before it ran." });
          continue;
        }
        const label = toolLabel(call.name, call.input);
        emit({ type: "tool", id: call.id, label, status: "running" });
        const out = await runTool(call.name, call.input, {
          signal: controller.signal,
          emit: toolEmit,
          approve: (req) =>
            new Promise<boolean>((resolve) => {
              if (controller.signal.aborted) return resolve(false);
              const request: ApprovalRequest = { id: randomUUID(), ...req };
              pendingApprovals.set(request.id, (ok) => {
                note(`${ok ? "Approved" : "Declined"}: ${req.title}`, ok ? "info" : "warn");
                resolve(ok);
              });
              emit({ type: "approval", request });
            }),
        });
        emit({ type: "tool", id: call.id, label, status: out.declined ? "denied" : out.isError ? "error" : "done" });
        const content: Anthropic.Beta.BetaToolResultBlockParam["content"] = out.image
          ? [
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: out.image } },
              { type: "text", text: out.text },
            ]
          : out.text;
        results.push({ type: "tool_result", tool_use_id: call.id, content, ...(out.isError ? { is_error: true } : {}) });
      }
      conv.messages.push({ role: "user", content: results });
      saveConversation(conv);
      if (controller.signal.aborted) break;
    }
    // A good turn clears earlier problems; a slow start stays flagged until a quick one.
    if (!slow) healthy("claude");
  } catch (err) {
    if (controller.signal.aborted || err instanceof Anthropic.APIUserAbortError) {
      note("Stopped.", "info");
    } else {
      console.error("Ava chat:", err);
      const message = friendlyError(err, local);
      problem("claude", "down", message);
      note(message, "error");
      emit({ type: "error", message });
    }
  } finally {
    running = null;
    const reply = turnText.join("\n\n");
    if (reply) conv.display.push({ kind: "ava", text: reply, at: new Date().toISOString() });
    saveConversation(conv);
    emit({ type: "done", reply: controller.signal.aborted ? "" : lastStepText });
  }
};
