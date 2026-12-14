import { Check, FolderOpen, Play, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SettingsPatch, SettingsView, SttStatus, VoiceOption } from "@shared/types";
import { speak } from "@/lib/speech";

/**
 * Settings: keys (write-only: the window never reads them back), her voice,
 * calendar and task sources, voice input status.
 */
export default function Settings({ view, onChange, onClose }: { view: SettingsView; onChange: (v: SettingsView) => void; onClose: () => void }) {
  const [anthropicKey, setAnthropicKey] = useState("");
  const [elevenKey, setElevenKey] = useState("");
  const [calendars, setCalendars] = useState("");
  const [tasksFiles, setTasksFiles] = useState(view.tasksFiles.join("\n"));
  const [voices, setVoices] = useState<VoiceOption[] | null>(null);
  const [voiceError, setVoiceError] = useState("");
  const [stt, setStt] = useState<SttStatus | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    void window.ava.stt.status().then(setStt);
  }, []);

  const save = async (patch: SettingsPatch, label: string) => {
    setError("");
    try {
      onChange(await window.ava.settings.set(patch));
      setSaved(label);
      setTimeout(() => setSaved(""), 2200);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Couldn't save.");
      return false;
    }
  };

  const loadVoices = async () => {
    setVoiceError("");
    try {
      setVoices(await window.ava.voice.list());
    } catch (err) {
      setVoices(null);
      setVoiceError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Couldn't load voices.");
    }
  };

  useEffect(() => {
    if (view.hasElevenLabsKey) void loadVoices();
  }, [view.hasElevenLabsKey]);

  return (
    <div className="absolute inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        ref={panelRef}
        className="scroll-thin no-drag h-full w-full max-w-[460px] overflow-y-auto border-l border-line bg-[hsl(222_35%_6%)] px-5 pt-4 pb-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[17px] font-semibold">Settings</h2>
          <button type="button" aria-label="Close settings" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-mute hover:bg-white/8 hover:text-ink">
            <X size={16} />
          </button>
        </div>
        {saved && (
          <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-moss">
            <Check size={14} /> {saved}
          </p>
        )}
        {error && <p className="mt-2 text-[12.5px] text-blush">{error}</p>}

        <Group title="Claude (her mind)" status={view.hasAnthropicKey ? "Key saved" : view.brain === "local" ? "Only for the Claude API" : "Needed"}>
          <p className="hint">
            From console.anthropic.com → API keys. It's stored encrypted on this PC and never shown again.
          </p>
          <KeyField value={anthropicKey} onChange={setAnthropicKey} placeholder={view.hasAnthropicKey ? "Paste a new key to replace it" : "sk-ant-…"} />
          <Row>
            <Btn disabled={!anthropicKey.trim()} onClick={async () => (await save({ anthropicKey }, "Anthropic key saved.")) && setAnthropicKey("")}>
              Save key
            </Btn>
            {view.hasAnthropicKey && <Btn ghost onClick={() => void save({ anthropicKey: "" }, "Anthropic key removed.")}>Remove</Btn>}
          </Row>
        </Group>

        <Group title="Her brain" status={view.brain === "local" ? `On this PC (${view.localModel})` : "Claude API (paid credits)"}>
          <p className="hint">
            On this PC she thinks with a model on your graphics card (Ollama), free and private, and hands real jobs (code, files, videos, 3D, the web) to Claude Code on your
            Claude subscription after you approve each one. The Claude API is smarter for everything but spends your API credit balance on every message.
          </p>
          <label className="mt-2 flex items-center gap-2 text-[13px]">
            <span className="text-mute">Use</span>
            <select
              value={view.brain}
              onChange={(e) => void save({ brain: e.target.value as SettingsView["brain"] }, "Brain saved. It applies from your next message.")}
              className="rounded-md border border-line bg-black/40 px-2 py-1 text-ink"
            >
              <option value="local">This PC + Claude Code (free)</option>
              <option value="claude">Claude API (paid credits)</option>
            </select>
          </label>
          {view.brain === "local" && (
            <label className="mt-2 flex items-center gap-2 text-[13px]">
              <span className="text-mute">Model</span>
              <select
                value={view.localModel}
                onChange={(e) => void save({ localModel: e.target.value }, "Model saved.")}
                className="rounded-md border border-line bg-black/40 px-2 py-1 text-ink"
              >
                <option value="qwen3:8b">qwen3 8B (quick, leaves room for her voice)</option>
                <option value="qwen3:14b">qwen3 14B (smarter, needs most of the GPU)</option>
              </select>
            </label>
          )}
        </Group>

        <Group
          title="Her voice"
          status={view.voiceEngine === "local" ? (view.localVoiceReady ? "Her own, on this PC" : "Own voice not installed") : view.voiceEngine === "elevenlabs" ? "ElevenLabs" : "Windows"}
        >
          <p className="hint">
            Her own voice is made on this PC by OmniVoice (an invented voice, English and Romanian; nothing leaves the PC). If it fails she uses ElevenLabs when a key is set, then the
            Windows voice.
            {!view.localVoiceReady && " To install it, run scripts\\setup-local-voice.ps1 (about 7 GB) and restart Ava."}
          </p>
          <label className="mt-2 flex items-center gap-2 text-[13px]">
            <span className="text-mute">Use</span>
            <select
              value={view.voiceEngine}
              onChange={(e) => void save({ voiceEngine: e.target.value as SettingsView["voiceEngine"] }, "Voice saved.")}
              className="rounded-md border border-line bg-black/40 px-2 py-1 text-ink"
            >
              <option value="local">Her own voice (this PC)</option>
              <option value="elevenlabs">ElevenLabs</option>
              <option value="windows">Windows voice</option>
            </select>
          </label>
          <Row>
            <Btn ghost onClick={() => void speak(`Hi${view.ownerName ? ` ${view.ownerName}` : ""}. This is how I sound now. Tell me if you'd like me warmer, calmer, or faster.`)}>Test in English</Btn>
            <Btn ghost onClick={() => void speak(`Bună${view.ownerName ? `, ${view.ownerName}` : ""}. Așa sună vocea mea acum. Spune-mi dacă vrei să fiu mai caldă, mai calmă sau mai rapidă.`)}>Test in Romanian</Btn>
          </Row>
          <label className="mt-3 flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={view.speakReplies} onChange={(e) => void save({ speakReplies: e.target.checked }, e.target.checked ? "She'll speak replies." : "Replies stay silent.")} />
            Speak her replies out loud
          </label>
        </Group>

        <Group title="ElevenLabs voice" status={view.hasElevenLabsKey ? (view.voiceId ? view.voiceName || "Voice chosen" : "Pick a voice") : "Optional"}>
          <p className="hint">Optional backup voice, from elevenlabs.io → your profile → API keys. Used when you pick it above, or when her own voice fails.</p>
          <KeyField value={elevenKey} onChange={setElevenKey} placeholder={view.hasElevenLabsKey ? "Paste a new key to replace it" : "ElevenLabs API key"} />
          <Row>
            <Btn disabled={!elevenKey.trim()} onClick={async () => (await save({ elevenLabsKey: elevenKey }, "ElevenLabs key saved.")) && setElevenKey("")}>
              Save key
            </Btn>
            {view.hasElevenLabsKey && <Btn ghost onClick={() => void save({ elevenLabsKey: "" }, "ElevenLabs key removed.")}>Remove</Btn>}
          </Row>
          {view.hasElevenLabsKey && (
            <div className="mt-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-mute">Voices in your account</span>
                <button type="button" onClick={() => void loadVoices()} className="flex items-center gap-1 text-[12px] text-mute hover:text-ink">
                  <RefreshCw size={12} /> Reload
                </button>
              </div>
              {voiceError && <p className="mt-1 text-[12px] text-blush">{voiceError}</p>}
              <ul className="scroll-thin mt-1.5 max-h-56 space-y-1 overflow-y-auto pr-1">
                {voices?.map((v) => (
                  <li
                    key={v.id}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${v.id === view.voiceId ? "border-holo/50 bg-holo/[0.07]" : "border-line"}`}
                  >
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void save({ voiceId: v.id, voiceName: v.name }, `Voice set to ${v.name}.`)}>
                      <span className="block truncate text-[13px] text-ink">{v.name}</span>
                      {v.description && <span className="block truncate text-[11.5px] text-mute">{v.description}</span>}
                    </button>
                    {v.previewUrl && (
                      <button type="button" aria-label={`Preview ${v.name}`} title="Preview" onClick={() => void new Audio(v.previewUrl).play()} className="text-mute hover:text-ink">
                        <Play size={14} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Group>

        <Group title="Voice input (on this PC)" status={stt?.ready ? "Ready" : "Not installed"}>
          <p className="hint">
            {stt?.ready ? `Using ${stt.model?.split("\\").pop()}.` : stt?.reason ?? "Checking…"} Talk with the mic button or Ctrl+Alt+Space (press again to send).
          </p>
          <label className="mt-2 flex items-center gap-2 text-[13px]">
            <span className="text-mute">Language</span>
            <select
              value={view.sttLanguage}
              onChange={(e) => void save({ sttLanguage: e.target.value }, "Language saved (applies after restarting Ava).")}
              className="rounded-md border border-line bg-black/40 px-2 py-1 text-ink"
            >
              <option value="auto">Detect (English or Romanian)</option>
              <option value="en">English</option>
              <option value="ro">Romanian</option>
            </select>
          </label>
        </Group>

        <Group title="Quiet hours" status={view.quietStart === view.quietEnd ? "Off" : `${view.quietStart}–${view.quietEnd}`}>
          <p className="hint">
            Reminders that fall in these hours wait and are said when they end; she tells you so when she sets one. Timers under three hours still ring. The same time twice turns quiet
            hours off.
          </p>
          <Row>
            <label className="flex items-center gap-2 text-[13px]">
              <span className="text-mute">From</span>
              <input
                type="time"
                value={view.quietStart}
                onChange={(e) => e.target.value && void save({ quietStart: e.target.value }, "Quiet hours saved.")}
                className="rounded-md border border-line bg-black/40 px-2 py-1 text-ink"
              />
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <span className="text-mute">to</span>
              <input
                type="time"
                value={view.quietEnd}
                onChange={(e) => e.target.value && void save({ quietEnd: e.target.value }, "Quiet hours saved.")}
                className="rounded-md border border-line bg-black/40 px-2 py-1 text-ink"
              />
            </label>
          </Row>
        </Group>

        <Group title="Startup" status={view.startWithWindows ? "On" : "Off"}>
          <p className="hint">
            Start Ava quietly when you sign in to Windows (only the widget and the tray icon show), so she's always there. Ctrl+Alt+A brings her up. Applies to the installed app, not development mode.
          </p>
          <label className="mt-2 flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              checked={view.startWithWindows}
              onChange={(e) => void save({ startWithWindows: e.target.checked }, e.target.checked ? "Ava will start with Windows." : "Ava won't start with Windows.")}
            />
            Start with Windows
          </label>
        </Group>

        <Group title={'Wake word ("Hi Ava")'} status={!view.wakeReady ? "Not installed" : view.wakeWord ? "Listening" : "Off"}>
          <p className="hint">
            Say "Hi Ava" (or "Hey Ava"), wait for the chime, then talk; she sends it when you pause. Heard on this PC only, by an offline speech model; nothing is sent
            anywhere until after the chime. Windows shows the microphone as in use while this is on.
          </p>
          {view.wakeReady ? (
            <label className="mt-2 flex items-center gap-2 text-[13px] text-ink">
              <input
                type="checkbox"
                checked={view.wakeWord}
                onChange={(e) => void save({ wakeWord: e.target.checked }, e.target.checked ? 'Listening for "Hi Ava".' : 'Not listening for "Hi Ava".')}
              />
              Listen for "Hi Ava"
            </label>
          ) : (
            <p className="hint mt-2 text-warn">Run scripts\setup-wake-word.ps1 once (about 40 MB), then restart Ava.</p>
          )}
        </Group>

        <Group title="Talking over her" status={view.bargeIn ? "On" : "Off"}>
          <p className="hint">
            While she speaks, she still listens (on this PC). Say "stop", "wait" or "gata" and she stops; say "Ava, …" with something new and she stops and answers
            that instead. Other voices (TV, videos, people in the room) don't stop her, so start with her name.
          </p>
          <label className="mt-2 flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              checked={view.bargeIn}
              onChange={(e) => void save({ bargeIn: e.target.checked }, e.target.checked ? "You can talk over her." : "She finishes before she listens.")}
            />
            Let me interrupt her by talking
          </label>
        </Group>

        <Group title="Desktop widget" status={view.showWidget ? `On, size ${view.widgetSize}` : "Off"}>
          <p className="hint">
            Her hologram on your desktop. Click her to open this window, press and hold to talk, drag to move her, right-click for a menu.
          </p>
          <label className="mt-2 flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              checked={view.showWidget}
              onChange={(e) => void save({ showWidget: e.target.checked }, e.target.checked ? "Widget shown." : "Widget hidden.")}
            />
            Show the widget
          </label>
          <label className="mt-1.5 flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              checked={view.widgetOnTop}
              onChange={(e) => void save({ widgetOnTop: e.target.checked }, e.target.checked ? "Widget stays on top." : "Widget can go behind windows.")}
            />
            Keep her above other windows
          </label>
          <div className="mt-2 flex items-center gap-2 text-[13px] text-ink">
            Size
            <div className="flex overflow-hidden rounded-lg border border-line" role="radiogroup" aria-label="Widget size">
              {(["S", "M", "L"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={view.widgetSize === s}
                  onClick={() => void save({ widgetSize: s }, `Widget size ${s}.`)}
                  className={`h-7 w-8 text-[12px] transition ${view.widgetSize === s ? "bg-holo text-void" : "text-mute hover:bg-white/5 hover:text-ink"}`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </Group>

        <Group title="Calendar (for briefings)" status={view.calendarUrlCount ? `${view.calendarUrlCount} connected` : "Not connected"}>
          <p className="hint">
            Paste each calendar's private iCal address, one per line. Google Calendar: Settings → your calendar → “Secret address in iCal format”. Outlook: Settings →
            Calendar → Shared calendars → Publish → ICS link. Stored encrypted; read-only.
          </p>
          <textarea
            value={calendars}
            onChange={(e) => setCalendars(e.target.value)}
            rows={3}
            placeholder={view.calendarUrlCount ? "Paste addresses to replace the saved ones" : "https://calendar.google.com/calendar/ical/…/basic.ics"}
            className="selectable mt-2 w-full resize-none rounded-lg border border-line bg-black/40 px-3 py-2 font-mono text-[12px] text-ink focus:border-holo/50 focus:outline-none"
          />
          <Row>
            <Btn disabled={!calendars.trim()} onClick={async () => (await save({ calendarUrls: calendars.split(/\s+/) }, "Calendars saved.")) && setCalendars("")}>
              Save calendars
            </Btn>
            {view.calendarUrlCount > 0 && <Btn ghost onClick={() => void save({ calendarUrls: [] }, "Calendars removed.")}>Remove all</Btn>}
          </Row>
        </Group>

        <Group title="Tasks" status={`${view.tasksFiles.length + 1} source${view.tasksFiles.length ? "s" : ""}`}>
          <p className="hint">
            Ava keeps her own task list. She also reads open “- [ ]” lines from any Markdown files you list here (e.g. notes in your Obsidian vault), one full path per line.
          </p>
          <textarea
            value={tasksFiles}
            onChange={(e) => setTasksFiles(e.target.value)}
            rows={3}
            placeholder="D:\Notes\Tasks.md"
            className="selectable mt-2 w-full resize-none rounded-lg border border-line bg-black/40 px-3 py-2 font-mono text-[12px] text-ink focus:border-holo/50 focus:outline-none"
          />
          <Btn onClick={() => void save({ tasksFiles: tasksFiles.split(/\r?\n/) }, "Task files saved.")}>Save task files</Btn>
        </Group>

        <Group title="Memory and data">
          <p className="hint">
            Everything she keeps is in <span className="font-mono">{view.dataDir}</span>: her memory of you (memory.md), her task list, and each day's conversation.
          </p>
          <Row>
            <Btn ghost onClick={() => void window.ava.settings.openMemory()}>Edit her memory</Btn>
            <Btn ghost onClick={() => void window.ava.settings.openDataFolder()}>
              <FolderOpen size={13} className="mr-1 inline" />
              Open data folder
            </Btn>
          </Row>
        </Group>
      </aside>
    </div>
  );
}

function Group({ title, status, children }: { title: string; status?: string; children: ReactNode }) {
  return (
    <section className="mt-5 border-t border-line pt-4 [&_.hint]:text-[12px] [&_.hint]:leading-relaxed [&_.hint]:text-mute">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-[13.5px] font-semibold text-ink">{title}</h3>
        {status && <span className="text-[11.5px] text-mute">{status}</span>}
      </div>
      {children}
    </section>
  );
}

function KeyField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <input
      type="password"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      className="selectable mt-2 w-full rounded-lg border border-line bg-black/40 px-3 py-2 font-mono text-[12.5px] text-ink focus:border-holo/50 focus:outline-none"
    />
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="mt-2 flex flex-wrap gap-2">{children}</div>;
}

function Btn({ children, onClick, disabled, ghost }: { children: ReactNode; onClick: () => void; disabled?: boolean; ghost?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`mt-2 rounded-lg px-3 py-1.5 text-[12.5px] transition disabled:opacity-40 ${
        ghost ? "bg-white/6 text-ink hover:bg-white/10" : "bg-holo font-semibold text-void hover:brightness-110"
      }`}
    >
      {children}
    </button>
  );
}
