/** Types shared by Ava's main process, preload bridge and window. */

/** One line in the chat as the window shows it. */
export type ChatItem =
  | { kind: "user"; text: string; at: string }
  | { kind: "ava"; text: string; at: string }
  | { kind: "note"; text: string; at: string; tone?: "info" | "warn" | "error" };

/** Streamed from the main process while Ava answers. */
export type ChatEvent =
  | { type: "turn-start" }
  | { type: "text"; delta: string }
  /** A new paragraph of her reply starts (after a tool call). */
  | { type: "text-break" }
  | { type: "tool"; id: string; label: string; status: "running" | "done" | "error" | "denied" }
  | { type: "approval"; request: ApprovalRequest }
  | { type: "note"; text: string; tone?: "info" | "warn" | "error" }
  | { type: "briefing"; briefing: Briefing }
  /** The turn is over. `reply` is her final words, ready to speak. */
  | { type: "done"; reply: string }
  | { type: "error"; message: string };

/** Ava wants to change something on the PC and needs the user's click first. */
export interface ApprovalRequest {
  id: string;
  title: string;
  /** Exact program, arguments, paths: what will actually happen. */
  detail: string[];
  /** Why she wants to do it, in her words (from the tool input). */
  reason?: string;
}

/** What the window may know about settings: never the keys themselves. */
export interface SettingsView {
  hasAnthropicKey: boolean;
  /** The owner's name from data/profile.json, or "". */
  ownerName: string;
  hasElevenLabsKey: boolean;
  voiceId: string;
  voiceName: string;
  speakReplies: boolean;
  calendarUrlCount: number;
  tasksFiles: string[];
  sttLanguage: string;
  /** Start Ava hidden in the tray when Windows signs in. */
  startWithWindows: boolean;
  /** The small hologram on the desktop. */
  showWidget: boolean;
  widgetOnTop: boolean;
  widgetSize: WidgetSize;
  /** Listen for "Hi Ava". */
  wakeWord: boolean;
  /** The wake-word model is installed (scripts\setup-wake-word.ps1). */
  wakeReady: boolean;
  /** Talking over her makes her stop and listen. */
  bargeIn: boolean;
  /** Where her voice comes from first: her own (on this PC), ElevenLabs, or Windows. */
  voiceEngine: VoiceEngine;
  /** Her own voice is installed (scripts\setup-local-voice.ps1). */
  localVoiceReady: boolean;
  /** Quiet hours, "HH:MM": reminders that fall inside wait until the end. Equal times: off. */
  quietStart: string;
  quietEnd: string;
  /** Who thinks: a model on their GPU (free) with Claude Code for real jobs, or the Claude API (paid credits). */
  brain: Brain;
  /** The Ollama model of the local brain. */
  localModel: string;
  dataDir: string;
}

/** Fields the window may write. Keys are write-only; send "" to clear one. */
export interface SettingsPatch {
  anthropicKey?: string;
  elevenLabsKey?: string;
  voiceId?: string;
  voiceName?: string;
  speakReplies?: boolean;
  /** Private iCal (ICS) addresses, one per calendar. */
  calendarUrls?: string[];
  /** Markdown files whose "- [ ]" lines are their open tasks. */
  tasksFiles?: string[];
  sttLanguage?: string;
  startWithWindows?: boolean;
  showWidget?: boolean;
  widgetOnTop?: boolean;
  widgetSize?: WidgetSize;
  wakeWord?: boolean;
  bargeIn?: boolean;
  voiceEngine?: VoiceEngine;
  quietStart?: string;
  quietEnd?: string;
  brain?: Brain;
  localModel?: string;
}

export type Brain = "local" | "claude";

export type VoiceEngine = "local" | "elevenlabs" | "windows";

export type WidgetSize = "S" | "M" | "L";

/** What Ava is doing, as the main window knows it; mirrored to the widget. */
export type Mood = "idle" | "thinking" | "speaking" | "listening" | "transcribing";

export interface VoiceOption {
  id: string;
  name: string;
  description: string;
  previewUrl?: string;
}

export interface SttStatus {
  ready: boolean;
  /** Why it isn't ready, in plain words. */
  reason?: string;
  binary?: string;
  model?: string;
}

export interface BriefingEvent {
  start: string;
  end?: string;
  allDay: boolean;
  title: string;
  location?: string;
  calendar?: string;
}

export interface BriefingProject {
  name: string;
  path: string;
  branch?: string;
  changed: number;
  lastCommit?: string;
  lastCommitAge?: string;
  note?: string;
}

export interface Briefing {
  generatedAt: string;
  today: BriefingEvent[];
  tomorrow: BriefingEvent[];
  calendarNote?: string;
  tasks: { text: string; file: string; due?: string }[];
  tasksNote?: string;
  projects: BriefingProject[];
}

/** Milliseconds from the moment they stopped talking; null if that moment didn't happen. */
export interface VoiceTiming {
  heard: number | null;
  firstWord: number | null;
  firstSound: number | null;
  done: number | null;
  /** Tools she used in the turn (web steps included). */
  tools: number;
}

export interface ReminderEvent {
  text: string;
  timer: boolean;
  /** It came due while she wasn't running; `at` says when. */
  missed: boolean;
  /** Said later than due while she was running (held through quiet hours, or the PC slept). */
  late: boolean;
  at: string;
}

/** The bridge the preload script exposes as `window.ava`. */
export interface AvaApi {
  chat: {
    /** `spoken`: they said it (she thinks less, to answer sooner). */
    send(text: string, spoken?: boolean): Promise<void>;
    /** One spoken turn's timings (ms from when they stopped talking), appended to data/voice-timings.log. */
    timing(t: VoiceTiming): void;
    /** A reminder or timer came due: say it. */
    onReminder(listener: (r: ReminderEvent) => void): () => void;
    stop(): Promise<void>;
    history(): Promise<ChatItem[]>;
    newConversation(): Promise<void>;
    onEvent(listener: (event: ChatEvent) => void): () => void;
  };
  approval: {
    answer(id: string, approved: boolean): Promise<void>;
  };
  settings: {
    get(): Promise<SettingsView>;
    set(patch: SettingsPatch): Promise<SettingsView>;
    openMemory(): Promise<void>;
    openDataFolder(): Promise<void>;
    /** Settings changed elsewhere (tray, widget menu). */
    onChanged(listener: (view: SettingsView) => void): () => void;
  };
  voice: {
    list(): Promise<VoiceOption[]>;
    /** MP3 bytes of her line, or null when ElevenLabs isn't set up or fails. */
    /** One piece of her reply as audio; `lang` is the whole reply's language. */
    /** `fine`: more natural, a little slower; for pieces made while she is already talking. */
    speak(text: string, lang?: "en" | "ro", fine?: boolean): Promise<ArrayBuffer | null>;
  };
  stt: {
    status(): Promise<SttStatus>;
    /** 16 kHz mono 16-bit WAV in, text out. */
    transcribe(wav: ArrayBuffer): Promise<string>;
  };
  window: {
    minimize(): Promise<void>;
    close(): Promise<void>;
    /** Show and focus the main window. */
    show(): Promise<void>;
    /** Ctrl+Alt+Space: toggles listening. */
    onPushToTalk(listener: (down: boolean) => void): () => void;
    /** The widget is held down (true) or released (false): listen while held. */
    onPushToTalkHold(listener: (down: boolean) => void): () => void;
    /** They said "Hi Ava": listen now, send when they pause. */
    onWake(listener: () => void): () => void;
    /** Someone asked for the Settings panel (from the widget menu). */
    onOpenSettings(listener: () => void): () => void;
    /** Where the cursor is on screen (screen pixels), whenever it moves while she's visible. */
    onCursor(listener: (point: { x: number; y: number }) => void): () => void;
    /** This window was shown (true) or hidden (false): she stops drawing while hidden. */
    onVisible(listener: (visible: boolean) => void): () => void;
    /** The main window reports what she's doing, for the widget. */
    reportPresence(presence: Presence): void;
    /** Her voice loudness (0-1) while speaking, for the widget's mouth. */
    reportLevel(level: number): void;
  };
  health: {
    get(): Promise<HealthIssue[]>;
    onChange(listener: (issues: HealthIssue[]) => void): () => void;
    /** The window reports a problem it saw (microphone, wake word), or null when it works again. */
    report(id: "mic" | "wake", level: HealthIssue["level"] | null, text?: string): void;
  };
  widget: {
    onPresence(listener: (presence: Presence) => void): () => void;
    onLevel(listener: (level: number) => void): () => void;
    onSettings(listener: (view: SettingsView) => void): () => void;
    /** Press and hold to talk: true when held long enough, false on release. */
    hold(down: boolean): void;
    /** A drag began; (dx, dy) is how far the pointer already moved since it was pressed. */
    dragStart(dx: number, dy: number): void;
    /** The pointer moved while dragging: main moves the widget with the cursor. */
    drag(): void;
    dragEnd(): void;
    /** Let clicks through to the desktop when the pointer is off her. */
    passThrough(on: boolean): void;
    menu(): void;
  };
}

/**
 * The tiny bridge of the hidden wake-word window (window.wake). That page may run
 * eval for the speech engine, so it gets nothing else: no chat, files or settings.
 */
export interface WakeBridge {
  /** Address of the speech model, served by the main process. */
  modelUrl: string;
  /** Heard the wake phrase. With clip (a 16-bit WAV around it), main asks Whisper to confirm first. */
  heard(text: string, confidence: number, clip?: ArrayBuffer): void;
  status(state: "loading" | "listening" | "paused" | "error", detail?: string): void;
  /** Main says whether to listen (off while she's busy, listening or speaking). */
  onControl(listener: (listen: boolean) => void): () => void;
  /** Development only: recordings to feed instead of the microphone. */
  testAudio(): Promise<ArrayBuffer[] | null>;
  /** Development only: every final result, for checking. */
  log(text: string): void;
}

/** A part of Ava that can break or slow down. */
export type HealthId = "claude" | "stt" | "voice" | "mic" | "wake" | "lag" | "startup";

/** Something not working ("down") or slow, in plain words. */
export interface HealthIssue {
  id: HealthId;
  level: "slow" | "down";
  text: string;
  since: string;
}

export interface Presence {
  mood: Mood;
  speaking: boolean;
}
