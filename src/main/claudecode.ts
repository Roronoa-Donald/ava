import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { profile, profilePrompt } from "./profile";

/**
 * Hands a job to Claude Code (headless, `claude -p`). It runs on the user's
 * Claude subscription: any API key is removed from its environment, so it can
 * never fall back to paid API credits. It brings their skills, CLAUDE.md files
 * and notes with it, which is why real work goes there and not to the small
 * local model.
 */

const CLAUDE_EXE = [join(homedir(), ".local", "bin", "claude.exe")].find(existsSync) ?? "claude";
const TIME_LIMIT_MS = 60 * 60_000;
const MAX_REPORT = 12_000;

const preamble = () => {
  const who = profile.ownerName || "the user";
  const notes = profile.notesIndex ? ` Read ${profile.notesIndex} for lessons from earlier work and open the notes that apply.` : "";
  const off = profile.offLimits.map((o) => `- Never touch ${o.path} (${o.label}).`).join("\n");
  return `You are Claude Code, working for ${who} on a job handed over by Ava, their desktop assistant. They are not watching this session: do the work and don't ask questions; where something is unclear, make the sensible choice and say so in your report.
Rules for this job:
- Follow your CLAUDE.md files and load the skill that fits the job.${notes}
- Never spend paid credits, never send messages, publish, buy, or delete their files. If a step needs one of those, stop before it and report exactly what you would run and what it costs.
${off ? `${off}\n` : ""}${profilePrompt("claude-code.md") ? `${profilePrompt("claude-code.md")}\n` : ""}- Finish with a short plain report for Ava to tell them: what you did, the files you made (full paths), the checks you ran and their results, and anything they must decide.

The job:
`;
};

export interface ClaudeCodeResult {
  ok: boolean;
  text: string;
}

const killTree = (pid?: number) => {
  if (!pid) return;
  try {
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } catch {
    /* already gone */
  }
};

export const runClaudeCode = (task: string, cwd: string, signal: AbortSignal) =>
  new Promise<ClaudeCodeResult>((done) => {
    const env = { ...process.env };
    // Subscription only: without these, Claude Code uses their claude.ai sign-in.
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"]) delete env[k];
    const started = Date.now();
    const extraDir = profile.claudeCodeDir && profile.claudeCodeDir !== cwd ? ["--add-dir", profile.claudeCodeDir] : [];
    const child = spawn(CLAUDE_EXE, ["-p", "--output-format", "json", "--permission-mode", "auto", ...extraDir], {
      cwd,
      env,
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c: Buffer) => (stderr = (stderr + c.toString("utf8")).slice(-8000)));
    child.stdin.end(preamble() + task, "utf8");
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, TIME_LIMIT_MS);
    const abort = () => killTree(child.pid);
    signal.addEventListener("abort", abort, { once: true });
    const finish = (r: ClaudeCodeResult) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      done(r);
    };
    child.on("error", (err) =>
      finish({ ok: false, text: `Claude Code couldn't start (${err.message}). It should be at ${CLAUDE_EXE}.` }),
    );
    child.on("close", (code) => {
      const minutes = ((Date.now() - started) / 60_000).toFixed(1);
      if (signal.aborted) return finish({ ok: false, text: "The user stopped Claude Code before it finished." });
      if (timedOut) return finish({ ok: false, text: `Claude Code ran past ${TIME_LIMIT_MS / 60_000} minutes and was stopped.` });
      const all = `${stdout}\n${stderr}`;
      if (/not logged in|please run \/login|invalid api key|authentication/i.test(all) && !/"result"/.test(stdout))
        return finish({
          ok: false,
          text: "Claude Code isn't signed in on this PC. Ask the user to run `claude auth login` once in a terminal and sign in with their Claude subscription account.",
        });
      try {
        const r = JSON.parse(stdout.trim().split("\n").filter(Boolean).at(-1) ?? "{}") as { result?: string; is_error?: boolean; num_turns?: number; subtype?: string };
        const body = (r.result ?? "").trim() || `(no report; ended with ${r.subtype ?? `exit code ${code}`})`;
        const cut = body.length > MAX_REPORT ? `${body.slice(0, MAX_REPORT)}\n[report cut]` : body;
        return finish({ ok: !r.is_error, text: `${cut}\n\n(Claude Code: ${r.num_turns ?? "?"} steps, ${minutes} min, on the subscription.)` });
      } catch {
        return finish({ ok: false, text: `Claude Code ended with exit code ${code} after ${minutes} min.\n${(stderr || stdout).slice(-3000)}` });
      }
    });
  });
