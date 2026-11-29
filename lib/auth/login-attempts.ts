type Attempt = { failures: number; lockedUntil: number };

const attempts = new Map<string, Attempt>();

function key(username: string): string {
  return username.trim().toLowerCase();
}

export function getLockRemainingMs(username: string): number {
  const entry = attempts.get(key(username));
  if (!entry) return 0;
  return Math.max(0, entry.lockedUntil - Date.now());
}

export function recordLoginFailure(
  username: string,
  maxAttempts: number,
  lockMinutes: number,
): { locked: boolean; remaining: number } {
  const k = key(username);
  const entry = attempts.get(k) ?? { failures: 0, lockedUntil: 0 };
  entry.failures += 1;
  if (entry.failures >= maxAttempts) {
    entry.lockedUntil = Date.now() + lockMinutes * 60_000;
    entry.failures = 0;
  }
  attempts.set(k, entry);
  return { locked: entry.lockedUntil > Date.now(), remaining: entry.failures };
}

export function clearLoginFailures(username: string): void {
  attempts.delete(key(username));
}
