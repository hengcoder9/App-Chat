import { appendEvent, eventsSince } from "./store";
import type { InboxEvent } from "./types";

/*
 * Inbox updates. Instead of a live connection (which can't span many serverless instances),
 * every change is appended to a shared, numbered event log, and open inboxes ask
 * GET /api/updates?since=<n> every few seconds.
 */

/** Records a change for open inboxes. Await it: on serverless, work left running after the response may be lost. */
export async function publish(event: InboxEvent): Promise<void> {
  try {
    await appendEvent(event);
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
