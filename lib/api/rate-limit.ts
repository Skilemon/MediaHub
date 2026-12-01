type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

/** Sweep at most once per interval, driven by requests (no timer). */
const SWEEP_INTERVAL = 60_000;
/** Hard cap: evict oldest buckets so a flood of IPs cannot grow the map forever. */
const MAX_BUCKETS = 2000;

let lastSweep = 0;
let lastCapWarn = 0;

export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  return "local";
}

export type RateLimitResult = { ok: true } | { ok: false; retryAfter: number };

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  maybeSweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    enforceCap();
    return { ok: true };
  }
  if (bucket.count >= limit) {
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  bucket.count += 1;
  return { ok: true };
}

/** Periodically drop expired buckets to avoid unbounded growth. */
export function sweepRateLimits(now = Date.now()): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/** Opportunistic sweep, capped at one full pass per SWEEP_INTERVAL. */
function maybeSweep(now: number): void {
  if (now - lastSweep < SWEEP_INTERVAL) return;
  lastSweep = now;
  sweepRateLimits(now);
  enforceCap();
}

/** Keep the map bounded even between sweeps. */
function enforceCap(): void {
  if (buckets.size <= MAX_BUCKETS) return;
  if (Date.now() - lastCapWarn > SWEEP_INTERVAL) {
    lastCapWarn = Date.now();
    console.warn(
      `[rate-limit] ${buckets.size} buckets exceeded ${MAX_BUCKETS}, evicting oldest`,
    );
  }
  for (const k of buckets.keys()) {
    if (buckets.size <= MAX_BUCKETS) break;
    buckets.delete(k);
  }
}
