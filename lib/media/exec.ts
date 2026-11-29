import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";

export type RunOptions = {
  cwd?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBuffer?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
};

export type RunResult = { stdout: string; stderr: string; code: number };

export function runCommand(
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      signal: options.signal,
    });

    const maxBuffer = options.maxBuffer ?? 8 * 1024 * 1024;
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          finish(
            new Error(
              `${command} 超时（${Math.round((options.timeoutMs ?? 0) / 1000)}s）`,
            ),
          );
        }, options.timeoutMs)
      : null;

    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) {
        error.message = `${error.message}\n${stderr.slice(-2000)}`;
        reject(error);
      } else {
        resolve({ stdout, stderr, code: 0 });
      }
    }

    child.stdout?.on("data", (data: Buffer) => {
      const text = data.toString("utf8");
      options.onStdout?.(text);
      if (stdout.length < maxBuffer) stdout += text;
    });
    child.stderr?.on("data", (data: Buffer) => {
      const text = data.toString("utf8");
      options.onStderr?.(text);
      if (stderr.length < maxBuffer) stderr += text;
    });

    child.on("error", (error) => finish(error));
    child.on("close", (code, signal) => {
      if (settled) return;
      if (code === 0) {
        finish();
      } else if (signal) {
        finish(new Error(`${command} 被信号 ${signal} 终止`));
      } else {
        finish(new Error(`${command} 退出码 ${code}`));
      }
    });
  });
}

export function runCommandToFile(
  command: string,
  args: string[],
  outputPath: string,
  options: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(outputPath);
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      signal: options.signal,
    });

    let stderr = "";
    let settled = false;

    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          finish(
            new Error(
              `${command} 超时（${Math.round((options.timeoutMs ?? 0) / 1000)}s）`,
            ),
          );
        }, options.timeoutMs)
      : null;

    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      out.close();
      if (error) {
        error.message = `${error.message}\n${stderr.slice(-2000)}`;
        reject(error);
      } else {
        resolve({ stdout: "", stderr, code: 0 });
      }
    }

    child.stdout?.pipe(out);
    child.stderr?.on("data", (data: Buffer) => {
      const text = data.toString("utf8");
      options.onStderr?.(text);
      if (stderr.length < 1024 * 1024) stderr += text;
    });
    child.on("error", (error) => finish(error));
    child.on("close", (code, signal) => {
      if (settled) return;
      if (code === 0) finish();
      else finish(new Error(`${command} 退出码 ${code ?? signal}`));
    });
  });
}
