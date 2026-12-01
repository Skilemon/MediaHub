type Attempt = {
  failures: number;
  lockedUntil: number;
  lastFailureAt: number;
  windowMs: number;
};

const attempts = new Map<string, Attempt>();

/** Sweep at most once per interval, driven by login attempts (no timer). */
const SWEEP_INTERVAL = 60_000;
/** Hard cap: evict oldest entries so random usernames cannot grow the map forever. */
const MAX_ENTRIES = 2000;

let lastSweep = 0;
let lastCapWarn = 0;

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
  const now = Date.now();
  const windowMs = lockMinutes * 60_000;
  const entry = attempts.get(k) ?? {
    failures: 0,
    lockedUntil: 0,
    lastFailureAt: 0,
    windowMs,
  };
  entry.windowMs = windowMs;

  // Sliding window: failures older than one window no longer count, so a
  // stray typo yesterday cannot push a user over the limit today.
  if (now - entry.lastFailureAt > windowMs) entry.failures = 0;

  entry.failures += 1;
  entry.lastFailureAt = now;
  if (entry.failures >= maxAttempts) {
    entry.lockedUntil = now + windowMs;
    entry.failures = 0;
  }

  maybeSweep(now);
  attempts.set(k, entry);
  enforceCap();
  return { locked: entry.lockedUntil > now, remaining: entry.failures };
}

export function clearLoginFailures(username: string): void {
  attempts.delete(key(username));
}

/** Drop entries that are no longer locked and whose failure window has expired. */
export function sweepLoginAttempts(now = Date.now()): number {
  let removed = 0;
  for (const [k, entry] of attempts) {
    if (entry.lockedUntil <= now && now - entry.lastFailureAt > entry.windowMs) {
      attempts.delete(k);
      removed += 1;
    }
  }
  return removed;
}

function maybeSweep(now: number): void {
  if (now - lastSweep < SWEEP_INTERVAL) return;
  lastSweep = now;
  sweepLoginAttempts(now);
  enforceCap();
}

/** Keep the map bounded even between sweeps. */
function enforceCap(): void {
  if (attempts.size <= MAX_ENTRIES) return;
  if (Date.now() - lastCapWarn > SWEEP_INTERVAL) {
    lastCapWarn = Date.now();
    console.warn(
      `[login-attempts] ${attempts.size} entries exceeded ${MAX_ENTRIES}, evicting oldest`,
    );
  }
  for (const k of attempts.keys()) {
    if (attempts.size <= MAX_ENTRIES) break;
    attempts.delete(k);
  }
}
