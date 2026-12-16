import { randomUUID } from "node:crypto";
import { releaseLease, tryLease } from "./store";

/** Identifies this process (instance) as a lease holder. */
export const INSTANCE_ID = randomUUID();

export class LeaseBusyError extends Error {
  constructor(name: string) {
    super(`${name} is busy. Try again in a moment.`);
    this.name = "LeaseBusyError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Keeps a held lease renewed. When it can no longer be sure it holds it (renewal refused, or failing
 * for half the lease time, or the timer itself ran too late), it aborts the signal and calls onLost
 * once, so the holder can stop before another instance takes over. Returns a stop function.
 */
function keepRenewed(name: string, owner: string, ttlMs: number, ctl: AbortController, onLost?: () => void) {
  let renewedAt = Date.now();
  let busy = false;
  const lost = (why: string) => {
    if (ctl.signal.aborted) return;
    console.error(`[lease] lost "${name}": ${why}`);
    ctl.abort(new LeaseBusyError(name));
    try {
      onLost?.();
    } catch (e) {
      console.error("[lease] onLost failed:", e);
    }
  };
  const timer = setInterval(async () => {
    if (busy || ctl.signal.aborted) return;
    // The process was stalled past the lease time: someone else may have held it meanwhile.
    if (Date.now() - renewedAt >= ttlMs) return lost("not renewed in time");
    busy = true;
    try {
      if (await tryLease(name, owner, ttlMs)) renewedAt = Date.now();
      else lost("another instance holds it");
    } catch (e) {
      if (Date.now() - renewedAt > ttlMs / 2) lost(`renewing failed (${(e as Error).message})`);
    } finally {
      busy = false;
    }
  }, Math.max(1000, ttlMs / 3));
  return () => clearInterval(timer);
}

/**
 * Runs fn while holding the shared lease `name`, so only one instance at a time does it
 * (e.g. uses the Telegram login). The lease is renewed while fn runs and released after.
 * If another instance holds it, waits up to waitMs, then throws LeaseBusyError.
 * `owner` defaults to this instance, so calls in the same instance can share one lease.
 * If the lease is lost while fn runs, fn's signal is aborted and onLost is called (fn is not cut off:
 * it should stop using what the lease protects).
 */
export async function withLease<T>(
  name: string,
  fn: (signal: AbortSignal) => Promise<T>,
  { ttlMs = 60_000, waitMs = 15_000, owner = INSTANCE_ID, onLost }: { ttlMs?: number; waitMs?: number; owner?: string; onLost?: () => void } = {},
): Promise<T> {
  const deadline = Date.now() + waitMs;
  while (!(await tryLease(name, owner, ttlMs))) {
    if (Date.now() >= deadline) throw new LeaseBusyError(name);
    await sleep(400 + Math.random() * 400);
  }
  const ctl = new AbortController();
  const stop = keepRenewed(name, owner, ttlMs, ctl, onLost);
  try {
    return await fn(ctl.signal);
  } finally {
    stop();
    await releaseLease(name, owner).catch(() => {});
  }
}

/** Takes the lease only if it's free right now; returns false (and runs nothing) otherwise. */
export async function tryWithLease<T>(
  name: string,
  fn: (signal: AbortSignal) => Promise<T>,
  ttlMs = 60_000,
  onLost?: () => void,
): Promise<{ ran: true; value: T } | { ran: false }> {
  const owner = randomUUID();
  if (!(await tryLease(name, owner, ttlMs))) return { ran: false };
  const ctl = new AbortController();
  const stop = keepRenewed(name, owner, ttlMs, ctl, onLost);
  try {
    return { ran: true, value: await fn(ctl.signal) };
  } finally {
    stop();
    await releaseLease(name, owner).catch(() => {});
  }
}
