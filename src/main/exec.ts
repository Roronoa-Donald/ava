import { spawn } from "node:child_process";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const MAX_OUT = 40_000;

/**
 * Runs a program with an argument list and no shell, so nothing in the
 * arguments is ever interpreted as extra commands.
 */
export const run = (program: string, args: string[], opts: { cwd?: string; timeoutMs?: number; signal?: AbortSignal } = {}) =>
  new Promise<RunResult>((done) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const child = spawn(program, args, {
      cwd: opts.cwd,
      shell: false,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    });
    const clip = (s: string, chunk: Buffer) => (s.length < MAX_OUT ? s + chunk.toString("utf8") : s);
    child.stdout.on("data", (c: Buffer) => (stdout = clip(stdout, c)));
    child.stderr.on("data", (c: Buffer) => (stderr = clip(stderr, c)));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, opts.timeoutMs ?? 120_000);
    const abort = () => child.kill();
    opts.signal?.addEventListener("abort", abort, { once: true });
    child.on("error", (err) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: stderr + String(err.message), timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", abort);
      const cut = (s: string) => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + "\n[... output cut]" : s);
      done({ code, stdout: cut(stdout), stderr: cut(stderr), timedOut });
    });
  });
