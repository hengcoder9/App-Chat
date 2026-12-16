import { onShutdown, shuttingDown } from "./shutdown";
import { appendEvent, eventsSince } from "./store";
import type { InboxEvent } from "./types";

/*
 * Inbox updates. Instead of a live connection (which can't span many serverless instances),
 * every change is appended to a shared, numbered event log, and open inboxes ask
 * GET /api/updates?since=<n> every few seconds.
 * On one machine (not Vercel) an inbox may instead ask with wait=1: the answer is held until
 * the next event (waitForUpdates), so changes show up at once.
 */

// Wakes the requests waiting for the next event. On globalThis: publish() runs in several bundled
// copies of this module (route handlers, the bot's polling started at boot), and all must wake the same waiters.
const W = globalThis as unknown as { __eventWaiters?: Set<() => void>; __eventVersion?: number };
const waiters = (W.__eventWaiters ??= new Set());

function wakeWaiters() {
  W.__eventVersion = (W.__eventVersion ?? 0) + 1;
  for (const wake of [...waiters]) wake();
}

// Stopping: answer every waiting request now, so the server can close without waiting for them.
onShutdown("events", wakeWaiters);

/** Records a change for open inboxes. Await it: on serverless, work left running after the response may be lost. */
export async function publish(event: InboxEvent): Promise<void> {
  try {
    await appendEvent(event);
    wakeWaiters();
  } catch (e) {
    // The change itself is saved; an inbox that misses the event picks it up on its next reload.
    console.error("[events] couldn't record an update:", (e as Error).message);
  }
}

/** A gap younger than this may be an event still being written by another instance: wait for it. */
const GAP_WAIT_MS = 10_000;

/**
 * Events after `since`. `reset` means the inbox fell too far behind (or the log restarted):
 * reload everything, then continue from `cursor`.
 */
export async function updatesSince(since: number): Promise<{ cursor: number; reset: boolean; events: InboxEvent[] }> {
  const { events, oldest, latest } = await eventsSince(since, 500);
  if (since > latest || (since < oldest - 1 && since < latest)) return { cursor: latest, reset: true, events: [] };
  // Event numbers are handed out before the event is written, so stop at a fresh gap
  // rather than skip an event that is about to appear.
  const out: InboxEvent[] = [];
  let cursor = since;
  for (const e of events) {
    if (e.seq !== cursor + 1 && Date.now() - e.at < GAP_WAIT_MS) break;
    out.push(e.event);
    cursor = e.seq;
  }
  return { cursor, reset: false, events: out };
}

/** Whether requests may wait for the next event: only in a long-lived process, never on Vercel. */
export const canWaitForUpdates = () => !process.env.VERCEL;

/**
 * Even without a wake-up, look again this often: events written by another process (a second copy
 * of the app on a shared store) don't wake this one, and a fresh gap needs a second look.
 */
const RECHECK_MS = 2_500;

/** Resolves after ms, at the next published event, or when signal aborts; whichever comes first. */
function nextEvent(ms: number, version: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    // Something was published since the caller last looked: no need to wait.
    if ((W.__eventVersion ?? 0) !== version || signal?.aborted || shuttingDown()) return resolve();
    waiters.add(done);
    signal?.addEventListener("abort", done, { once: true });
    timer = setTimeout(done, ms);
  });
}

/**
 * Like updatesSince, but when there is nothing new yet, waits up to waitMs for the next event and
 * answers as soon as one arrives (or with an empty list at the end). Stops waiting when `signal`
 * aborts (the browser went away) or the server is stopping. Waits only where canWaitForUpdates().
 */
export async function waitForUpdates(since: number, waitMs: number, signal?: AbortSignal) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const version = W.__eventVersion ?? 0;
    const u = await updatesSince(since);
    const left = deadline - Date.now();
    if (u.reset || u.events.length || !canWaitForUpdates() || left <= 0 || signal?.aborted || shuttingDown()) return u;
    await nextEvent(Math.min(RECHECK_MS, left), version, signal);
  }
}
