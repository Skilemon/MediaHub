import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearLoginFailures,
  getLockRemainingMs,
  recordLoginFailure,
  sweepLoginAttempts,
} from "@/lib/auth/login-attempts";

const T0 = new Date("2026-01-01T00:00:00Z");
const LOCK_MINUTES = 10;
const MAX_ATTEMPTS = 5;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Module state is shared across tests; drop this test's records so the next
  // one starts from a clean count for the same usernames.
  for (const name of ["alice", "bob", "carol", "dave", "erin"]) {
    clearLoginFailures(name);
  }
  for (let i = 0; i < 2500; i += 1) clearLoginFailures(`flood_${i}`);
});

describe("login attempts", () => {
  it("returns 0 when no failure has been recorded", () => {
    expect(getLockRemainingMs("alice")).toBe(0);
  });

  it("locks only once the threshold is reached", () => {
    for (let i = 0; i < MAX_ATTEMPTS - 1; i += 1) {
      const result = recordLoginFailure("alice", MAX_ATTEMPTS, LOCK_MINUTES);
      expect(result.locked).toBe(false);
      expect(getLockRemainingMs("alice")).toBe(0);
    }

    const last = recordLoginFailure("alice", MAX_ATTEMPTS, LOCK_MINUTES);
    expect(last.locked).toBe(true);
    expect(getLockRemainingMs("alice")).toBe(LOCK_MINUTES * 60_000);
  });

  it("normalizes case and surrounding whitespace", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      recordLoginFailure("alice", MAX_ATTEMPTS, LOCK_MINUTES);
    }

    // Same account, different spelling: must not grant a fresh budget.
    expect(getLockRemainingMs("  ALICE ")).toBeGreaterThan(0);
  });

  it("releases the lock when it expires", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      recordLoginFailure("bob", MAX_ATTEMPTS, LOCK_MINUTES);
    }
    expect(getLockRemainingMs("bob")).toBeGreaterThan(0);

    vi.advanceTimersByTime(LOCK_MINUTES * 60_000 + 1);
    expect(getLockRemainingMs("bob")).toBe(0);
  });

  it("forgets failures that fall outside the sliding window", () => {
    for (let i = 0; i < MAX_ATTEMPTS - 1; i += 1) {
      recordLoginFailure("carol", MAX_ATTEMPTS, LOCK_MINUTES);
    }

    // Past the window, the earlier four failures no longer count.
    vi.advanceTimersByTime(LOCK_MINUTES * 60_000 + 1);
    const next = recordLoginFailure("carol", MAX_ATTEMPTS, LOCK_MINUTES);

    expect(next.locked).toBe(false);
    expect(next.remaining).toBe(1);
  });

  it("sweeps entries whose lock and failure window have both expired", () => {
    recordLoginFailure("dave", MAX_ATTEMPTS, LOCK_MINUTES);
    expect(sweepLoginAttempts()).toBe(0);

    vi.advanceTimersByTime(LOCK_MINUTES * 60_000 + 1);
    sweepLoginAttempts();

    // A swept entry restarts its count instead of resuming it.
    expect(recordLoginFailure("dave", MAX_ATTEMPTS, LOCK_MINUTES).remaining).toBe(1);
  });

  it("keeps entries that are still locked", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      recordLoginFailure("erin", MAX_ATTEMPTS, LOCK_MINUTES);
    }

    sweepLoginAttempts();

    expect(getLockRemainingMs("erin")).toBeGreaterThan(0);
  });

  it("evicts the oldest entries once the map exceeds the cap", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    // The cap is 2000; insert well past it to force eviction of the earliest.
    for (let i = 0; i < 2500; i += 1) {
      recordLoginFailure(`flood_${i}`, MAX_ATTEMPTS, LOCK_MINUTES);
    }

    // flood_0 is long gone, so it starts counting from 1 again.
    expect(recordLoginFailure("flood_0", MAX_ATTEMPTS, LOCK_MINUTES).remaining).toBe(1);
    // A recently inserted key keeps its history.
    expect(recordLoginFailure("flood_2499", MAX_ATTEMPTS, LOCK_MINUTES).remaining).toBe(2);
    expect(warn).toHaveBeenCalled();
  });

  it("clears the record after a successful login", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      recordLoginFailure("alice", MAX_ATTEMPTS, LOCK_MINUTES);
    }
    expect(getLockRemainingMs("alice")).toBeGreaterThan(0);

    clearLoginFailures("alice");
    expect(getLockRemainingMs("alice")).toBe(0);
  });
});
