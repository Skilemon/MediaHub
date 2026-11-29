import { existsSync } from "node:fs";

/**
 * Load .env.local / .env for standalone processes (worker, scripts).
 * Next.js loads these automatically for the web process.
 */
export function loadEnvFiles(cwd = process.cwd()) {
  if (typeof process.loadEnvFile !== "function") return;
  for (const file of [".env.local", ".env"]) {
    const full = `${cwd}/${file}`;
    if (!existsSync(full)) continue;
    try {
      process.loadEnvFile(full);
    } catch {
      // Ignore malformed env files; config validation will surface real problems.
    }
  }
}
