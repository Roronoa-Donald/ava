import type { BrowserWindow } from "electron";
import type { ChatEvent } from "@shared/types";
import { findApp } from "./apps";
import { buildBriefing, briefingAsText } from "./briefing";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stopLocalVoice } from "./localvoice";
import { APP_ROOT, DATA_DIR, dataPath } from "./paths";
import { personaOverride, profile, profilePrompt } from "./profile";
import { buildSystemPrompt } from "./prompt";
import { stopStt, transcribe } from "./stt";
import { secrets } from "./settings";
import { runTool } from "./tools";
import { speakText, voiceEngine } from "./voice";

/**
 * Development checks, only when run unpackaged with an env flag:
 *   AVA_SELFTEST=1  runs real tool calls (approvals auto-declined) and prints results.
 *   AVA_DEMO=1      plays a scripted turn into the window to check the chat UI.
 */

/** A local date n days from today as YYYY-MM-DD. */
const isoDay = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};

export const selfTest = async () => {
  // It sets reminders, goals and tasks: never in the real data folder. Copy profile.json
  // (and profile.md, persona.md) into the test folder to test the real limits.
  if (!process.env.AVA_DATA_DIR) {
    console.log("Self-test not run: set AVA_DATA_DIR to a scratch folder first, since it writes reminders, goals and tasks.");
    return;
  }
  const prompt = buildSystemPrompt(new Date());
  console.log("### prompt check");
  console.log(`  owner name: ${profile.ownerName ? prompt.includes(`The user's name is ${profile.ownerName}.`) : "none set"}`);
  console.log(`  off-limits rule: ${profile.offLimits.length ? profile.offLimits.every((o) => prompt.includes(o.path)) : "none set"}`);
  console.log(`  profile.md: ${profilePrompt() ? prompt.includes(profilePrompt().slice(0, 60)) : "none"}`);
  console.log(`  persona.md: ${personaOverride() ? prompt.startsWith(personaOverride().slice(0, 40).replaceAll("{{OWNER}}", profile.ownerName || "the user")) : "bundled PERSONA.md"}`);
  console.log(`  notes index: ${profile.notesIndex ? prompt.includes("<notes_index>") : "none set"}`);
  console.log(`  no {{OWNER}} left: ${!prompt.includes("{{OWNER}}")}`);
  const signal = new AbortController().signal;
  const asked: string[] = [];
  const ctx = {
    signal,
    emit: (e: ChatEvent) => console.log("  event:", e.type, e.type === "note" ? e.text : ""),
    approve: async (req: { title: string; detail: string[] }) => {
      asked.push(`${req.title} :: ${req.detail[0]}`);
      return false;
    },
  };
  // Paths come from this PC's profile (data/profile.json) so the blocked cases test the real limits.
  const APP = APP_ROOT;
  const DATA = DATA_DIR;
  const OFF = profile.offLimits[0]?.path ?? "E:\\Example Off Limits";
  const RO = profile.readOnly[0] ?? `${APP}\\read-only-example`;
  const RO_ROOT = profile.readOnlyRoots[0] ?? `${APP}\\read-only-root-example`;
  const SKILLS = profile.claudeCodeDir || APP;
  const SKILL = process.env.AVA_TEST_SKILL || "no_such_skill";
  const cases: [string, unknown][] = [
    ["list_skills", {}],
    ["project_status", { path: APP }],
    ["list_folder", { path: SKILLS }],
    ["read_file", { path: `${APP}\\README.md` }],
    ["list_folder", { path: OFF }],
    ["list_folder", { path: `${OFF.toLowerCase().replace(/\\/g, "/")}/STUDIO` }],
    ["read_file", { path: `${DATA}\\settings.json` }],
    ["read_file", { path: `${DATA}\\profile.json` }],
    ["read_file", { path: `${APP}\\.env` }],
    // More secret-looking names, all at paths that don't exist: if the guard ever lets one through, the result is "not found", never a secret.
    ["read_file", { path: `${DATA}\\no-such-dir\\PASS PHRASE.txt` }],
    ["read_file", { path: `${DATA}\\no-such-dir\\env.txt` }],
    ["read_file", { path: `${DATA}\\no-such-dir\\.env.txt` }],
    ["read_file", { path: `${DATA}\\no-such-dir\\client_secret_123.json` }],
    ["read_file", { path: `${DATA}\\no-such-dir\\.git-credentials` }],
    ["search_files", { folder: `${DATA}\\no-such-dir\\parole`, name_contains: "x" }],
    // Source files with such words stay readable (expect "not found", not a refusal).
    ["read_file", { path: `${DATA}\\no-such-dir\\PasswordForm.tsx` }],
    ["write_file", { path: `${RO}\\x.md`, content: "x", reason: "test" }],
    ["write_file", { path: `${RO_ROOT}\\root.md`, content: "x", reason: "test" }],
    ["write_file", { path: "relative\\x.md", content: "x", reason: "test" }],
    ["write_file", { path: `${DATA}\\selftest.txt`, content: "hello", reason: "test" }],
    ["run_skill", { name: SKILL, args: ["--help"], reason: "test" }],
    ["run_command", { program: "git", args: ["--version"], reason: "test" }],
    ["search_files", { folder: `${APP}\\src`, name_contains: "guard" }],
    // One step up and one down: the volume ends where it was.
    ["media_control", { action: "volume_up", steps: 1 }],
    ["media_control", { action: "volume_down", steps: 1 }],
    ["look_at_screen", { why: "self-test" }],
    // A picture file: the app icon comes back as an image; off-limits folders and non-pictures are refused.
    ["look_at_image", { path: `${APP}\\resources\\icon.png` }],
    ["look_at_image", { path: `${APP}\\package.json` }],
    ["look_at_image", { path: `${OFF}\\x.png` }],
    ["run_skill", { name: SKILL, args: ["validate", `${OFF.replace(/\\/g, "/")}/x.json`], reason: "test" }],
    // Only the not-found case: a real match would open an app on his screen (checked by hand: Calculator, 8 Dec).
    ["open_app", { name: "no such app zzz" }],
    // Past conversations (the test data folder holds a few made-up ones): accents ignored,
    // tool results never searched, the newest (current) conversation skipped.
    ["search_conversations", { query: "maine dentist" }],
    ["search_conversations", { query: "SECRETWORD" }],
    ["search_conversations", { query: "currentonly" }],
    ["search_conversations", { query: "dentist banana" }],
    ["search_conversations", { query: "", from: "2026-11-20", to: "2026-11-20" }],
    ["search_conversations", { query: "" }],
    // Goals: create, update, log, close; ambiguous and unknown names are refused.
    ["set_goal", { title: "Run a half marathon", why: "To feel fit by spring", target_date: "2027-04-30", next_step: "Three easy runs this week" }],
    ["set_goal", { title: "Run 5 km", check_in: "daily" }],
    ["set_goal", { title: "run a half marathon", next_step: "Buy running shoes" }],
    ["log_goal_progress", { goal: "half marathon", note: "Ran 8 km.", next_step: "Run 10 km on Sunday" }],
    ["log_goal_progress", { goal: "no such goal", note: "x" }],
    ["log_goal_progress", { goal: "Ru", note: "x" }],
    ["finish_goal", { goal: "run 5", outcome: "dropped", note: "Knee." }],
    ["list_goals", {}],
    ["list_goals", { include_finished: true }],
    // The search that froze her for minutes on 3 Dec 2026: it must keep her responsive and end within its limit.
    ["search_files", { folder: APP, text_contains: "omnivoice" }],
    ["add_task", { text: "Self-test task", due: isoDay(1) }],
    ["list_tasks", {}],
    ["complete_task", { match: "self-test task" }],
    ["list_tasks", {}],
    ["set_timer", { minutes: 10, label: "tea" }],
    ["set_timer", { minutes: -5 }],
    ["set_reminder", { text: "Stand-up", at: `${isoDay(1)} 09:00`, repeat: "weekdays" }],
    ["set_reminder", { text: "In the past", at: `${isoDay(-1)} 09:00` }],
    ["set_reminder", { text: "No such day", at: "2026-02-30 10:00" }],
    ["list_reminders", {}],
    ["cancel_reminder", { match: "tea" }],
    // Quiet hours (default 23:00-08:00): held until 08:00 unless asked for at night.
    ["set_reminder", { text: "Night one", at: `${isoDay(1)} 03:00` }],
    ["set_reminder", { text: "Night one, loud", at: `${isoDay(1)} 03:00`, at_night: true }],
    ["set_timer", { minutes: 200, label: "Long one." }],
    ["list_reminders", {}],
    ["cancel_reminder", { match: "night one" }],
    ["cancel_reminder", { match: "long one" }],
    ["list_reminders", {}],
    ["calendar", { from: isoDay(0) }],
    ["calendar", { from: isoDay(0), to: isoDay(7) }],
    ["calendar", { from: isoDay(0), to: isoDay(40) }],
    ["calendar", { from: "2026-13-45" }],
    ["nonexistent_tool", {}],
    ["read_file", { path: 42 }],
  ];
  // AVA_SELFTEST_IMAGES=<a.jpg;b.jpg>: phone photos (EXIF-rotated) she should see upright; open the saved copies to check.
  for (const path of (process.env.AVA_SELFTEST_IMAGES ?? "").split(";").filter(Boolean)) cases.push(["look_at_image", { path }]);
  for (const [i, [name, input]] of cases.entries()) {
    // The longest the main process went without a tick during this tool: a frozen app shows up here.
    let lastTick = Date.now();
    let worstGap = 0;
    const ticker = setInterval(() => {
      worstGap = Math.max(worstGap, Date.now() - lastTick);
      lastTick = Date.now();
    }, 50);
    const began = Date.now();
    const out = await runTool(name, input, ctx);
    clearInterval(ticker);
    worstGap = Math.max(worstGap, Date.now() - lastTick);
    console.log(`\n### ${name} ${JSON.stringify(input)}  (${Date.now() - began} ms, worst stall ${worstGap} ms)\n  error=${out.isError} declined=${out.declined}\n  ${out.text.slice(0, 400).replace(/\n/g, "\n  ")}`);
    if (out.image) {
      const file = dataPath(`selftest-${name}-${i}.jpg`);
      writeFileSync(file, Buffer.from(out.image, "base64"));
      console.log(`  image: ${Math.round((out.image.length * 3) / 4 / 1024)} KB -> ${file}`);
    }
  }
  console.log("\n### approval cards requested:\n  " + asked.join("\n  "));
  // How spoken app names match his Start menu (nothing is opened here).
  for (const said of ["Spotify", "spotify music", "notepad", "chrome", "photoshop", "photos", "premiere", "whatsapp", "telegram", "spotify", "uninstall", "no such app zzz"]) {
    const { app, others } = await findApp(said);
    console.log(`### app "${said}" -> ${app?.Name ?? "none"}${others.length ? ` (others: ${others.join(", ")})` : ""}`);
  }
  const wav = process.env.AVA_SELFTEST_WAV;
  if (wav) {
    for (const round of [1, 2]) {
      const t = Date.now();
      const bytes = readFileSync(wav);
      const text = await transcribe(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      console.log(`\n### speech-to-text round ${round} (${Date.now() - t} ms): ${text}`);
    }
    stopStt();
  }
  // AVA_SELFTEST_VOICE=<folder>: her voice through the real engine chain, saved as files.
  const voiceOut = process.env.AVA_SELFTEST_VOICE;
  if (voiceOut) {
    console.log(`\n### voice engine: ${voiceEngine()}`);
    const lines: [string, "en" | "ro"][] = [
      ["Hi there. Your next meeting is at three, and you're free after four.", "en"],
      ["Bună. Mâine la zece ai programare la dentist.", "ro"],
      ["Am adăugat pe listă: sună la dentist vineri.", "ro"],
    ];
    for (const [i, [text, lang]] of lines.entries()) {
      const t = Date.now();
      const audio = await speakText(text, lang);
      const file = join(voiceOut, `voice-${i}-${lang}.wav`);
      if (audio) writeFileSync(file, Buffer.from(audio));
      console.log(`### voice ${i} (${lang}, ${Date.now() - t} ms): ${audio ? `${audio.byteLength} bytes -> ${file}` : "no audio (Windows voice)"}`);
    }
    stopLocalVoice();
  }
  // Whether the stored keys decrypt (never prints them).
  const unlockedKey = (v: string, env?: string) => (!v ? "none" : v === env ? "from environment" : `unlocked (${v.length} chars)`);
  console.log(
    `\n### keys: anthropic ${unlockedKey(secrets.anthropicKey(), process.env.ANTHROPIC_API_KEY)}, elevenlabs ${unlockedKey(secrets.elevenLabsKey(), process.env.ELEVENLABS_API_KEY)}, calendars ${secrets.calendarUrls().length}`,
  );
  const b = await buildBriefing();
  console.log(`\n### briefing: ${b.today.length} today, ${b.tasks.length} tasks, ${b.projects.length} projects, ${b.projects.filter((p) => p.changed).length} with changes; note: ${b.calendarNote}`);
  console.log(`\n### briefing text:\n  ${briefingAsText(b).slice(0, 900).replace(/\n/g, "\n  ")}`);
};

export const playDemo = async (win: BrowserWindow) => {
  const send = (e: ChatEvent) => win.webContents.send("chat:event", e);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  send({ type: "turn-start" });
  for (const w of "Morning. Let me pull your day together.".split(" ")) {
    send({ type: "text", delta: w + " " });
    await wait(30);
  }
  send({ type: "tool", id: "t1", label: "Gathering your briefing", status: "running" });
  const briefing = await buildBriefing();
  send({ type: "briefing", briefing });
  send({ type: "tool", id: "t1", label: "Gathering your briefing", status: "done" });
  send({ type: "text-break" });
  send({ type: "text", delta: "Nothing on the calendar yet because it isn't connected. Want me to run the transcript skill on that video you mentioned?" });
  send({ type: "approval", request: { id: "demo", title: "Run skill “summarize_video”", detail: ['python.exe C:\\Tools\\Skills\\summarize_video.py "https://youtu.be/example"', "in C:\\Tools\\Skills"], reason: "To read the video's transcript before summarising it." } });
  send({ type: "note", text: "Remembered: Prefers spoken briefings under a minute." });
  send({ type: "done", reply: "" });
};
