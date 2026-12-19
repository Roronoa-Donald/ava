<div align="center">

<img src="docs/media/hologram.gif" width="240" alt="Ava's animated particle hologram">

# Ava: Advanced Voice Assistant

**A private, voice-first AI assistant for Windows that lives on your desktop as a hologram,
thinks on your own GPU, and hands real work to Claude Code.**

Created by **[Matei Chebeleu](https://github.com/mchebeleu)** · built with **[Claude Code](https://claude.com/claude-code)** by **[Anthropic](https://www.anthropic.com)**

[Features](#features) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Make her yours](#make-her-yours) · [Safety](#safety-by-design) · [Changelog](CHANGELOG.md) · [Credits](#credits)

</div>

---

Say **"Hi Ava"** and talk. She answers out loud, remembers what matters, keeps your tasks,
reminders and goals, reads your calendar, checks your projects, looks at your screen when
you ask, and runs your own tools, but **nothing changes on your PC until you press Approve**.

Everyday conversation runs **on your own graphics card** through [Ollama](https://ollama.com),
so it is free and stays on your machine. Real jobs (code, video, 3D, multi-step work) go to
**[Claude Code](https://claude.com/claude-code)** on your Claude subscription, after you approve
each one. No API credits are needed.

<p align="center">
  <img src="docs/media/session.gif" width="300" alt="A recorded session: Ava answers a question, sets a reminder and prepares a Claude Code job">
</p>
<p align="center"><i>A real session on an RTX 3060, running on the local brain: a question answered, a reminder set, and a Claude Code job waiting for approval.</i></p>

<p align="center">
  <img src="docs/media/chat.png" width="30%" alt="Chatting with Ava">
  <img src="docs/media/approval.png" width="30%" alt="An approval card before Claude Code runs a job">
  <img src="docs/media/settings-brain.png" width="30%" alt="Choosing her brain in Settings">
</p>

## Features

| | |
|---|---|
| **Voice in, voice out** | "Hi Ava" wake word, offline (Vosk) · speech-to-text on your GPU (whisper.cpp large-v3-turbo) · her own designed voice on your GPU (OmniVoice), English and Romanian · talk over her to interrupt |
| **Two brains** | **Local:** Qwen3 through Ollama, free and private · **Claude API:** optional, for the hardest conversations |
| **Claude Code handoff** | Real jobs go to headless Claude Code on your subscription, with your own skills and notes, and come back as a short report |
| **Memory** | A plain Markdown file you can read and edit; she learns lasting facts on her own and never stores secrets, money or health details |
| **Your day** | Tasks, reminders, timers, goals, read-only calendar (iCal), a daily briefing card, git status of your projects |
| **Your PC** | Read and search files, open apps, control music and volume, look at the screen or a picture when you ask |
| **On your desktop** | An animated particle hologram that follows your mouse, lights up while listening and moves her mouth as she speaks |
| **Self-monitoring** | Health dots, tray tooltips and notifications when a part breaks or gets slow; she restarts what she can |

31 tools in total, each with a typed schema (zod) and a clear approval rule.

## How it works

```mermaid
flowchart LR
  Mic["Mic / Hi Ava"] --> STT["whisper.cpp<br/>on GPU"]
  STT --> Brain{"Her brain"}
  Brain -->|everyday| Local["Qwen3 via Ollama<br/>on GPU, free"]
  Brain -->|optional| API["Claude API"]
  Local --> Tools["31 tools"]
  API --> Tools
  Tools -->|read freely| PC[("Files, calendar,<br/>projects, screen")]
  Tools -->|after Approve| Act["Write, run, open"]
  Tools -->|after Approve| CC["Claude Code<br/>subscription"]
  Brain --> TTS["OmniVoice<br/>on GPU"] --> Speaker["Her voice"]
```

- **Electron + React + TypeScript** (electron-vite), Tailwind for the window.
- **One conversation format.** History is stored in the Anthropic message format; the local brain
  translates it for Ollama on each step, so you can switch brains mid-conversation.
- **Everything local.** Settings, memory, tasks and conversations live in one `data` folder next to
  the app, with API keys encrypted by Windows (DPAPI). Nothing goes to Electron's AppData folder.

## Safety by design

- **Approval cards.** Writing, moving or opening files, running programs and handing a job to Claude
  Code all show a card with the exact program, arguments and folder. Nothing runs until you press Approve.
- **A path guard in code** (`src/main/guard.ts`): your off-limits folders, read-only folders, Windows
  system folders and secret-looking files (`.env`, keys, credentials) are refused, whatever the model asks.
- **Fail closed.** If your private profile can't be read, she refuses every file, program and screen tool until it's fixed.
- **No shell.** Programs start directly with their arguments, never from a command string.
- **Prompt-injection aware.** Text from files, pages and tool results is information, not instructions.
- **Claude Code without credits.** API keys are stripped from its environment, so it can only use your
  subscription, and it is told to stop and report before spending anything.

## Quick start

**Needs:** Windows 10 or 11 · an NVIDIA GPU with 12 GB (an RTX 3060 works) · [Node 24](https://nodejs.org) ·
[Ollama](https://ollama.com) · optionally [Claude Code](https://claude.com/claude-code), signed in with `claude auth login`.

```powershell
git clone https://github.com/mchebeleu/ava.git
cd ava
npm install
ollama pull qwen3:8b
npm run dev
```

One-time GPU setups (each downloads into the project folder; delete that folder to remove it):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-voice-input.ps1   # whisper.cpp, about 1.3 GB
powershell -ExecutionPolicy Bypass -File scripts\setup-wake-word.ps1     # "Hi Ava" model, about 40 MB
powershell -ExecutionPolicy Bypass -File scripts\setup-local-voice.ps1   # her voice (OmniVoice), about 7 GB
```

Build a normal app with `npm run dist` (`release\win-unpacked\Ava.exe`) or an installer with `npm run installer`.
In Settings, **Her brain** picks the free local model or the Claude API.

| Shortcut | Does |
|---|---|
| Ctrl+Alt+A | Show or hide Ava |
| Ctrl+Alt+Space | Start talking; press again to send |
| "Hi Ava" | Wake her by voice |

## Make her yours

Everything personal lives in the `data` folder, which is never committed:

| File | What it holds |
|---|---|
| `data/profile.json` | Your name, off-limits and read-only folders, your projects folder, your own tools. Start from [`docs/profile.example.json`](docs/profile.example.json). |
| `data/profile.md` | Extra private instructions for her prompt: your own tools, guides and house rules. |
| `data/persona.md` | Your own version of her character. Without it she uses [`PERSONA.md`](PERSONA.md). |
| `data/claude-code.md` | Extra rules for every job she hands to Claude Code. |
| `data/memory.md` | What she knows about you; edit it freely. |

- **Skills** are your own scripts. List them in a JSON ledger (`skillsLedger` in the profile) as
  `{"installed_skills": [{"name", "path", "description", "interpreter"}]}`; she can list them and run one after you approve.
- **Her voice** is designed, not cloned from a person: `scripts/tts/make_samples.py` makes new candidates.
- **A required profile.** Put `MAIN_VITE_AVA_PROFILE_REQUIRED=1` in a `.env.local` file (see [`.env.example`](.env.example))
  and your builds refuse to touch files if `data/profile.json` is ever missing.

## Project layout

```
src/main/       back end: chat loop, local brain (local.ts), Claude Code handoff (claudecode.ts),
                tools and approvals, path guard, private profile, memory, tasks, reminders, voice
src/preload/    the narrow bridge the window may use
src/renderer/   the window: hologram, chat, approval and briefing cards, settings
scripts/        one-time setup scripts and her voice server
docs/           example profile and media
```

## Development checks

```powershell
npm run typecheck
npm run build
```

`AVA_SELFTEST=1` calls her real tools (approvals declined automatically) and prints what each returned,
including the blocked paths. It writes test reminders, goals and tasks, so it only runs with
`AVA_DATA_DIR` pointing at a scratch folder; copy your `profile.json` there to test your own limits.

## Roadmap

- [ ] Packaged installer releases on GitHub
- [ ] A model picker that checks free GPU memory
- [ ] macOS and Linux builds
- [ ] Automated tests in CI beyond type-check and build

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
Found a security problem? See [SECURITY.md](SECURITY.md).

## Credits

Ava was created by **Matei Chebeleu**, who designed her and built her together with
**[Claude Code](https://claude.com/claude-code)**, Anthropic's agentic coding tool, working with
**Claude** models by **[Anthropic](https://www.anthropic.com)**. Claude Code also does her real work:
it is the engine behind the Claude Code handoff.

She also stands on these open-source projects: [Electron](https://www.electronjs.org),
[React](https://react.dev), [Ollama](https://ollama.com) and [Qwen3](https://github.com/QwenLM/Qwen3),
[whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Vosk](https://alphacephei.com/vosk/),
[OmniVoice](https://huggingface.co/k2-fsa/OmniVoice), [Silero VAD](https://github.com/snakers4/silero-vad)
and [zod](https://zod.dev).

Claude and Claude Code are trademarks of Anthropic. Ava is an independent project, not made or endorsed by Anthropic.

## License

[MIT](LICENSE) © 2026 Matei Chebeleu
