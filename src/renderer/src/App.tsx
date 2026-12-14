import { Mic, Minus, Plus, Send, Settings as SettingsIcon, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ApprovalRequest, Briefing, ChatEvent, ChatItem, HealthIssue, Mood, SettingsView } from "@shared/types";
import ApprovalCard from "@/components/ApprovalCard";
import BriefingCard from "@/components/BriefingCard";
import Hologram from "@/components/Hologram";
import Settings from "@/components/Settings";
import { cancelRecording, isRecording, micLevel, startRecording, stopRecording } from "@/lib/recorder";
import { chime, speakStream, stopSpeaking, voiceLevel } from "@/lib/speech";
import { type Interruption, otherTalkWhileSpeaking, stopWatching, watchForInterruption } from "@/lib/bargein";
import { startVad, stopVad, warmVad } from "@/lib/vad";

type Entry =
  | (ChatItem & { key: string })
  | { kind: "tool"; key: string; label: string; status: "running" | "done" | "error" | "denied" }
  | { kind: "approval"; key: string; request: ApprovalRequest; answer?: boolean }
  | { kind: "briefing"; key: string; briefing: Briefing };

let seq = 0;
const key = () => `e${++seq}`;
const now = () => new Date().toISOString();

/**
 * Conversation mode: when they spoke to her, she keeps listening briefly after
 * her spoken reply so they can answer without saying "Ava" again. Silence ends it.
 * The short delay lets the tail of her own voice die away before the mic opens.
 */
const FOLLOW_UP_DELAY_MS = 350;
const FOLLOW_UP_WAIT_MS = 2500; // the window closes two to three seconds after her reply
const WAKE_WAIT_MS = 6000;
/**
 * Voice detection while she listens: they have finished when 1 s passes without
 * speech (it was 1.1 s of quiet on the loudness meter, which TV or a fan kept open).
 */
const LISTEN_VAD = { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 250, redemptionMs: 1000, preSpeechPadMs: 300 };

const MOOD_LABEL: Record<Mood, string> = {
  idle: "Here",
  thinking: "Thinking",
  speaking: "Speaking",
  listening: "Listening",
  transcribing: "Hearing you",
};

export default function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [mood, setMood] = useState<Mood>("idle");
  const [speaking, setSpeaking] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ownerName = useRef("");
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [micLvl, setMicLvl] = useState(0);
  const [shown, setShown] = useState(true);
  const [issues, setIssues] = useState<HealthIssue[]>([]);
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const getLook = useCallback(() => cursor.current, []);
  const liveKey = useRef<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** The last message came from their voice (not typing): her reply opens a follow-up window. */
  const voiceTurn = useRef(false);
  const followUpRef = useRef<(() => void) | null>(null);
  /** Her reply being spoken while it is written (see speakStream). */
  const replyVoice = useRef<ReturnType<typeof speakStream> | null>(null);
  /** A spoken turn's clock: when they stopped talking, then each step (ms since). */
  const timing = useRef<{ t0: number; heard: number | null; firstWord: number | null; firstSound: number | null; done: number | null; tools: number } | null>(null);
  const sendTiming = () => {
    const t = timing.current;
    timing.current = null;
    if (t) window.ava.chat.timing({ heard: t.heard, firstWord: t.firstWord, firstSound: t.firstSound, done: t.done, tools: t.tools });
  };
  const sinceStop = () => (timing.current ? performance.now() - timing.current.t0 : null);
  /** Reminders that came due while she was busy, said once she's free. */
  const pendingReminders = useRef<string[]>([]);

  const push = useCallback((e: Entry) => setEntries((list) => [...list, e]), []);

  useEffect(() => {
    void window.ava.settings.get().then((s) => {
      setSettings(s);
      ownerName.current = s.ownerName;
      // The free local brain needs no key; only the Claude API brain does.
      if (s.brain === "claude" && !s.hasAnthropicKey) setSettingsOpen(true);
    });
    void window.ava.chat.history().then((items) => setEntries(items.map((i) => ({ ...i, key: key() }))));
  }, []);

  // ── Reminders and timers ──────────────────────────────────────────────────
  const [reminderTick, setReminderTick] = useState(0);
  /** The reminder being said: the next waits until it's done (or cut off). */
  const reminderVoice = useRef<ReturnType<typeof speakStream> | null>(null);
  const sayReminder = useCallback((line: string) => {
    if (settingsRef.current?.speakReplies === false) return;
    const voice = speakStream({
      onStart: () => {
        setSpeaking(true);
        setMood("speaking");
      },
      onEnd: () => {
        setSpeaking(false);
        setMood((m) => (m === "speaking" ? "idle" : m));
        setReminderTick((n) => n + 1); // the next one, if any
      },
    });
    reminderVoice.current = voice;
    voice.push(line);
    voice.end();
  }, []);
  useEffect(
    () =>
      window.ava.chat.onReminder((r) => {
        const ro = /[ăâîșşțţ]/i.test(r.text);
        const when = new Date(r.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        // "Matei, a reminder: …" with the owner's name (data/profile.json), or just "A reminder: …".
        const name = ownerName.current;
        const say = (t: string) => (name ? `${name}, ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t);
        const line = say(
          r.missed
            ? ro
              ? `Cât timp am fost oprită a trecut un memento de la ${when}: ${r.text}`
              : `While I was off you had a reminder at ${when}: ${r.text}`
            : r.late
              ? ro
                ? `De mai devreme, de la ${when}: ${r.text}`
                : `From earlier, at ${when}: ${r.text}`
              : r.timer
                ? r.text
                : ro
                  ? `Un memento: ${r.text}`
                  : `A reminder: ${r.text}`,
        );
        push({ kind: "note", key: key(), text: `${r.timer ? "Timer" : "Reminder"}: ${r.text}${r.missed || r.late ? ` (was due at ${when})` : ""}`, at: now() });
        pendingReminders.current.push(line);
        setReminderTick((n) => n + 1);
      }),
    [push],
  );
  // Said when she's free: not over her own reply, not while they're talking.
  useEffect(() => {
    if (settingsRef.current?.speakReplies === false) return void (pendingReminders.current = []); // the notification is enough
    if (busy || speaking || mood === "listening" || mood === "transcribing") return;
    // One at a time: a second one due at the same moment must not cut off the first.
    if (reminderVoice.current?.active) return;
    const line = pendingReminders.current.shift();
    if (line) sayReminder(line);
  }, [busy, speaking, mood, reminderTick, sayReminder]);

  // Events streamed from the main process while she answers.
  useEffect(
    () =>
      window.ava.chat.onEvent((e: ChatEvent) => {
        switch (e.type) {
          case "turn-start":
            liveKey.current = null;
            setBusy(true);
            setMood("thinking");
            replyVoice.current =
              settingsRef.current?.speakReplies === false
                ? null
                : speakStream({
                    onStart: () => {
                      if (timing.current && timing.current.firstSound === null) timing.current.firstSound = sinceStop();
                      setSpeaking(true);
                      setMood("speaking");
                    },
                    // Waiting for a tool between sentences: still mouth, thinking glow.
                    onPause: () => {
                      setSpeaking(false);
                      setMood("thinking");
                    },
                    onResume: () => {
                      setSpeaking(true);
                      setMood("speaking");
                    },
                    onEnd: () => {
                      const spoke = replyVoice.current?.spoke ?? false;
                      setSpeaking(false);
                      setMood((m) => (m === "speaking" || m === "thinking" ? "idle" : m));
                      sendTiming();
                      // They were talking to her: keep the conversation open for their answer.
                      if (spoke && voiceTurn.current) window.setTimeout(() => followUpRef.current?.(), FOLLOW_UP_DELAY_MS);
                    },
                  });
            break;
          case "text":
            if (timing.current && timing.current.firstWord === null) timing.current.firstWord = sinceStop();
            replyVoice.current?.push(e.delta);
            setEntries((list) => {
              const k = liveKey.current;
              if (k) return list.map((x) => (x.key === k && x.kind === "ava" ? { ...x, text: x.text + e.delta } : x));
              const nk = key();
              liveKey.current = nk;
              return [...list, { kind: "ava", key: nk, text: e.delta.trimStart(), at: now() }];
            });
            break;
          case "text-break":
            liveKey.current = null;
            replyVoice.current?.flush();
            break;
          case "tool":
            liveKey.current = null;
            if (e.status === "running") {
              replyVoice.current?.flush();
              if (timing.current) timing.current.tools++;
            }
            setEntries((list) => {
              const i = list.findIndex((x) => x.kind === "tool" && x.key === e.id);
              if (i < 0) return [...list, { kind: "tool", key: e.id, label: e.label, status: e.status }];
              const next = [...list];
              next[i] = { kind: "tool", key: e.id, label: e.label, status: e.status };
              return next;
            });
            break;
          case "approval":
            liveKey.current = null;
            push({ kind: "approval", key: e.request.id, request: e.request });
            break;
          case "briefing":
            liveKey.current = null;
            push({ kind: "briefing", key: key(), briefing: e.briefing });
            break;
          case "note":
            liveKey.current = null;
            push({ kind: "note", key: key(), text: e.text, tone: e.tone, at: now() });
            break;
          case "error":
            break; // shown as a note by the main process
          case "done": {
            liveKey.current = null;
            setBusy(false);
            if (timing.current) timing.current.done = sinceStop();
            // A reply wholly in (brackets): not for her; it stays silent and the conversation ends.
            if (/^\(.*\)$/s.test(e.reply.trim())) voiceTurn.current = false;
            const voice = replyVoice.current;
            if (voice) voice.end(); // she finishes what she's saying; onEnd sets her idle
            else {
              setMood("idle");
              sendTiming();
            }
            break;
          }
        }
      }),
    [push],
  );

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [entries]);

  const send = useCallback(
    (text: string) => {
      const words = text.trim();
      if (!words || busy) return;
      stopSpeaking();
      setSpeaking(false);
      push({ kind: "user", key: key(), text: words, at: now() });
      setDraft("");
      if (!voiceTurn.current) timing.current = null;
      void window.ava.chat.send(words, voiceTurn.current);
    },
    [busy, push],
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    voiceTurn.current = false;
    send(draft);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      voiceTurn.current = false;
      send(draft);
    }
  };

  // ── Voice in ───────────────────────────────────────────────────────────────
  /** Stops the microphone, turns what they said into text and sends it. */
  const finishListening = useCallback(async () => {
    setMood("transcribing");
    timing.current = { t0: performance.now(), heard: null, firstWord: null, firstSound: null, done: null, tools: 0 };
    try {
      const wav = await stopRecording();
      if (!wav) {
        timing.current = null;
        setMood("idle");
        return;
      }
      const text = await window.ava.stt.transcribe(wav);
      setMood("idle");
      if (timing.current) timing.current.heard = sinceStop();
      if (!text) timing.current = null;
      if (text) {
        voiceTurn.current = true;
        send(text);
      }
    } catch (err) {
      setMood("idle");
      push({ kind: "note", key: key(), text: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "I couldn't hear that.", tone: "warn", at: now() });
    }
  }, [push, send]);

  /** Opens the microphone. False when it couldn't (the reason is shown as a note). */
  const startListening = useCallback(async () => {
    const status = await window.ava.stt.status();
    if (!status.ready) {
      push({ kind: "note", key: key(), text: `Voice input isn't set up yet: ${status.reason} See the README, step 4.`, tone: "warn", at: now() });
      return false;
    }
    stopSpeaking();
    setSpeaking(false);
    try {
      await startRecording();
      window.ava.health.report("mic", null);
      setMood("listening");
      return true;
    } catch {
      cancelRecording();
      push({ kind: "note", key: key(), text: "I can't reach the microphone. Check Windows' microphone privacy settings.", tone: "warn", at: now() });
      window.ava.health.report("mic", "down", "I can't reach the microphone. Check Windows' microphone privacy settings.");
      return false;
    }
  }, [push]);

  const toggleListening = useCallback(async () => {
    if (isRecording()) await finishListening();
    else await startListening();
  }, [finishListening, startListening]);

  useEffect(() => window.ava.window.onPushToTalk(() => void toggleListening()), [toggleListening]);

  // Press and hold on the desktop widget: listen while held, send on release.
  const holdDown = useRef(false);
  const holdStarting = useRef(false);
  useEffect(
    () =>
      window.ava.window.onPushToTalkHold(async (down) => {
        holdDown.current = down;
        if (!down) {
          if (isRecording() && !holdStarting.current) await finishListening();
          return;
        }
        if (isRecording() || holdStarting.current) return;
        holdStarting.current = true;
        const ok = await startListening();
        holdStarting.current = false;
        // Let go before the microphone was ready: nothing worth sending.
        if (ok && !holdDown.current) {
          cancelRecording();
          setMood("idle");
        }
      }),
    [finishListening, startListening],
  );

  // Hands-free listening: after "Hi Ava" (with a soft chime) or after her spoken
  // reply in a voice conversation (no chime). Listens until they pause and sends it.
  // Timers, not animation frames, because this window is usually hidden behind the widget.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const listenHandsFree = useCallback(
    async (opts: { chime: boolean; waitMs: number; followUp?: boolean }) => {
      if (busyRef.current || isRecording() || holdStarting.current) return;
      // The TV or other people talked while she answered: what comes next is most likely
      // more of it, not their reply (13 Dec). They call her again with "Hi Ava".
      const othersTalking = () => opts.followUp && otherTalkWhileSpeaking() > 0;
      if (othersTalking()) {
        console.log(`Ava follow-up ${new Date().toLocaleTimeString()}: others talked while she spoke, not listening`);
        voiceTurn.current = false;
        return;
      }
      holdStarting.current = true;
      setMood("listening");
      if (opts.chime) await chime();
      const ok = await startListening();
      holdStarting.current = false;
      if (!ok) return setMood("idle");
      const startedAt = Date.now();
      let spoke = false;
      let loudMs = 0;
      let quietSince = 0;
      // Voice detection decides when they have finished; the loudness meter only if it couldn't load.
      let finished = false;
      const byVoice = await startVad(LISTEN_VAD, {
        onRealStart: () => {
          spoke = true;
        },
        onEnd: () => {
          finished = true;
        },
      });
      const timer = window.setInterval(() => {
        if (!isRecording()) {
          window.clearInterval(timer);
          if (byVoice) void stopVad();
          return;
        }
        const now = Date.now();
        if (!byVoice) {
          const level = micLevel();
          // Loudness thresholds are first guesses, not tuned on their microphone.
          if (level > 0.12) {
            loudMs += 50;
            if (loudMs >= 150) spoke = true;
            quietSince = 0;
          } else {
            loudMs = 0;
            if (level < 0.07 && !quietSince) quietSince = now;
          }
        }
        const done = (send: boolean) => {
          window.clearInterval(timer);
          if (byVoice) void stopVad();
          if (send) void finishListening();
          else {
            cancelRecording();
            setMood("idle");
            // Silence: the conversation is over until they call her again.
            voiceTurn.current = false;
          }
        };
        if (othersTalking()) {
          // Judged a moment after the window opened (talk still going on as she stopped).
          console.log(`Ava follow-up ${new Date().toLocaleTimeString()}: others were talking as she stopped, not listening`);
          done(false);
        } else if (!spoke && now - startedAt > opts.waitMs) done(false); // nothing said
        else if (byVoice ? finished : spoke && quietSince && now - quietSince > 1100) done(true); // they paused
        else if (now - startedAt > 20_000) done(true); // long request: send what we have
      }, 50);
    },
    [finishListening, startListening],
  );
  followUpRef.current = () => void listenHandsFree({ chime: false, waitMs: FOLLOW_UP_WAIT_MS, followUp: true });

  // Talking over her (lib/bargein.ts): she pauses when they start, then stops, or carries on if it was noise.
  /** What they said over her while a turn was still running: sent once it has stopped. */
  const pendingSpoken = useRef<string | null>(null);
  const interrupt = useCallback(
    (i: Interruption) => {
      stopSpeaking();
      setSpeaking(false);
      if (i.kind === "stop") {
        voiceTurn.current = false;
        if (busyRef.current) void window.ava.chat.stop();
        setMood("idle");
        return;
      }
      if (i.kind === "listen") {
        // Her name in the middle of a video's chatter: stop, chime, and hear them out.
        if (busyRef.current) void window.ava.chat.stop();
        void listenHandsFree({ chime: true, waitMs: WAKE_WAIT_MS });
        return;
      }
      voiceTurn.current = true;
      if (busyRef.current) {
        pendingSpoken.current = i.text;
        void window.ava.chat.stop();
      } else send(i.text);
    },
    [send, listenHandsFree],
  );
  useEffect(() => {
    if (busy || !pendingSpoken.current) return;
    const text = pendingSpoken.current;
    pendingSpoken.current = null;
    voiceTurn.current = true;
    send(text);
  }, [busy, send]);
  useEffect(() => {
    if (!speaking || settings?.bargeIn === false) return;
    const log = (line: string) => console.log(`Ava barge-in ${new Date().toLocaleTimeString()}: ${line}`);
    log("she started speaking, listening for them");
    void watchForInterruption(interrupt, log);
    return () => {
      log("she stopped speaking");
      void stopWatching();
    };
  }, [speaking, settings?.bargeIn, interrupt]);
  useEffect(() => warmVad(), []);
  useEffect(() => window.ava.window.onWake(() => void listenHandsFree({ chime: true, waitMs: WAKE_WAIT_MS })), [listenHandsFree]);

  // What she's doing, for the widget. Her voice level is pumped by a timer (not
  // animation frames), so it keeps flowing while this window is hidden.
  useEffect(() => window.ava.window.reportPresence({ mood, speaking }), [mood, speaking]);
  useEffect(() => {
    if (!speaking) return;
    const id = window.setInterval(() => window.ava.window.reportLevel(voiceLevel()), 33);
    return () => window.clearInterval(id);
  }, [speaking]);

  useEffect(() => window.ava.window.onOpenSettings(() => setSettingsOpen(true)), []);
  useEffect(
    () =>
      window.ava.window.onCursor((p) => {
        cursor.current = p;
      }),
    [],
  );
  useEffect(() => window.ava.window.onVisible(setShown), []);
  useEffect(() => {
    void window.ava.health.get().then(setIssues);
    return window.ava.health.onChange(setIssues);
  }, []);
  useEffect(() => window.ava.settings.onChanged(setSettings), []);

  useEffect(() => {
    if (mood !== "listening") return setMicLvl(0);
    let raf = 0;
    const tick = () => {
      setMicLvl(micLevel());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mood]);

  const stop = () => {
    // Stop also ends the conversation: no follow-up listening.
    voiceTurn.current = false;
    stopSpeaking();
    setSpeaking(false);
    if (busy) void window.ava.chat.stop();
    setMood("idle");
  };

  const newConversation = async () => {
    stop();
    await window.ava.chat.newConversation();
    setEntries([]);
  };

  const answer = (id: string, ok: boolean) => {
    setEntries((list) => list.map((x) => (x.kind === "approval" && x.key === id ? { ...x, answer: ok } : x)));
    void window.ava.approval.answer(id, ok);
  };

  const empty = entries.length === 0;

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      <div className="stage-glow pointer-events-none absolute inset-0" />

      {/* Title bar */}
      <header className="drag relative z-20 flex h-10 shrink-0 items-center gap-3 px-4">
        <span className="font-display text-[13px] font-semibold tracking-[0.42em] text-ink/90">AVA</span>
        <span className="flex items-center gap-1.5 text-[11px] text-mute">
          <span
            className={`h-1.5 w-1.5 rounded-full ${mood === "listening" ? "bg-blush pulse-dot" : mood === "idle" ? "bg-moss" : "bg-holo pulse-dot"}`}
          />
          {MOOD_LABEL[mood]}
        </span>
        {issues.length > 0 && (
          <span
            role="status"
            title={issues.map((i) => i.text).join("\n")}
            className={`flex min-w-0 items-center gap-1.5 truncate text-[11px] ${issues.some((i) => i.level === "down") ? "text-[hsl(0_90%_70%)]" : "text-warn"}`}
          >
            <span className={`health-dot h-1.5 w-1.5 shrink-0 rounded-full ${issues.some((i) => i.level === "down") ? "down" : "slow"}`} />
            <span className="truncate">
              {issues[0].text}
              {issues.length > 1 && ` (+${issues.length - 1})`}
            </span>
          </span>
        )}
        <div className="no-drag ml-auto flex items-center gap-0.5 text-mute">
          <IconButton label="New conversation" onClick={() => void newConversation()}>
            <Plus size={15} />
          </IconButton>
          <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon size={15} />
          </IconButton>
          <IconButton label="Minimise" onClick={() => void window.ava.window.minimize()}>
            <Minus size={15} />
          </IconButton>
          <IconButton label="Hide to tray" onClick={() => void window.ava.window.close()}>
            <X size={15} />
          </IconButton>
        </div>
      </header>

      {/* Her hologram */}
      <section className="relative z-0 flex shrink-0 justify-center" style={{ height: empty ? "62%" : "44%" }} aria-hidden>
        <div className="relative h-full" style={{ aspectRatio: "0.82" }}>
          <Hologram
            speaking={speaking}
            getLevel={voiceLevel}
            getLook={getLook}
            paused={!shown}
            fps={speaking ? 60 : 30}
            exposure={0.8}
            framing="bust"
            className="holo-fade absolute inset-0 h-full w-full"
          />
        </div>
        <div className="holo-cone pointer-events-none absolute bottom-[7%] left-1/2 h-10 w-56 -translate-x-1/2 opacity-70" />
        <div className="holo-emitter pointer-events-none absolute bottom-[6%] left-1/2 h-3 w-40 -translate-x-1/2 rounded-[50%]" />
      </section>

      {/* Conversation */}
      <main ref={logRef} className="log-fade scroll-thin relative z-10 min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-3">
        {empty ? (
          <p className="mt-2 text-center text-sm text-mute">
            {settings && (settings.brain === "local" || settings.hasAnthropicKey) ? `Talk to me${settings.ownerName ? `, ${settings.ownerName}` : ""}. Ask for your briefing, or anything else.` : "Add your Anthropic key in Settings and I can talk."}
          </p>
        ) : (
          <div className="mx-auto flex max-w-[640px] flex-col gap-2.5">
            {entries.map((e) => (
              <EntryView key={e.key} entry={e} onAnswer={answer} />
            ))}
          </div>
        )}
      </main>

      {/* Composer */}
      <form onSubmit={onSubmit} className="relative z-10 shrink-0 px-4 pb-4">
        <div className="mx-auto flex max-w-[640px] items-end gap-2 rounded-2xl border border-line bg-panel/80 p-1.5 pl-4 backdrop-blur">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            placeholder={mood === "listening" ? "Listening… press the mic or Ctrl+Alt+Space to send" : "Message Ava"}
            className="selectable max-h-36 min-h-[38px] flex-1 resize-none bg-transparent py-2 text-[14px] leading-snug text-ink placeholder:text-mute/70 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void toggleListening()}
            aria-label={mood === "listening" ? "Stop and send what I said" : "Talk (Ctrl+Alt+Space)"}
            title={mood === "listening" ? "Stop and send" : "Talk (Ctrl+Alt+Space)"}
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition ${
              mood === "listening" ? "listen-ring bg-blush/90 text-void" : "text-mute hover:bg-white/5 hover:text-ink"
            }`}
            style={{ ["--lvl" as string]: micLvl }}
          >
            <Mic size={17} />
          </button>
          {busy || speaking ? (
            <button type="button" onClick={stop} aria-label="Stop" title="Stop" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/10 text-ink hover:bg-white/15">
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send"
              disabled={!draft.trim()}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-holo text-void transition hover:brightness-110 disabled:bg-white/10 disabled:text-mute"
            >
              <Send size={15} />
            </button>
          )}
        </div>
      </form>

      {settingsOpen && settings && (
        <Settings
          view={settings}
          onChange={setSettings}
          onClose={() => {
            setSettingsOpen(false);
            inputRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="grid h-7 w-8 place-items-center rounded-md hover:bg-white/8 hover:text-ink">
      {children}
    </button>
  );
}

function EntryView({ entry, onAnswer }: { entry: Entry; onAnswer: (id: string, ok: boolean) => void }) {
  switch (entry.kind) {
    case "user":
      return (
        <div className="rise selectable ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-white/[0.07] px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap text-ink">
          {entry.text}
        </div>
      );
    case "ava":
      return <div className="rise selectable max-w-[92%] text-[14.5px] leading-relaxed whitespace-pre-wrap text-[hsl(195_60%_90%)]">{entry.text}</div>;
    case "note":
      return (
        <div
          className={`rise selectable text-[12px] ${entry.tone === "error" ? "text-blush" : entry.tone === "warn" ? "text-warn" : "text-mute"}`}
        >
          {entry.text}
        </div>
      );
    case "tool":
      return (
        <div className="rise flex items-center gap-2 font-mono text-[11.5px] text-mute">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              entry.status === "running" ? "bg-holo pulse-dot" : entry.status === "done" ? "bg-moss" : entry.status === "denied" ? "bg-warn" : "bg-blush"
            }`}
          />
          {entry.label}
          {entry.status === "error" && " — failed"}
          {entry.status === "denied" && " — declined"}
        </div>
      );
    case "approval":
      return <ApprovalCard request={entry.request} answer={entry.answer} onAnswer={onAnswer} />;
    case "briefing":
      return <BriefingCard briefing={entry.briefing} />;
  }
}
