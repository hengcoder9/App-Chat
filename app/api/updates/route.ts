import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { accessOf, subscriptionRequired } from "@/lib/billing";
import { canWaitForUpdates, updatesSince, waitForUpdates } from "@/lib/events";
import { visibleTo } from "@/lib/ownership";
import { syncTelegram, touchTelegramLive } from "@/lib/platforms/telegram-user";
import type { Conversation, InboxEvent } from "@/lib/types";
import { getLang } from "@/lib/i18n/server-lang";
import { trPlatform } from "@/lib/i18n/platform";
import type { Lang } from "@/lib/i18n";

export const dynamic = "force-dynamic";
// The answer is immediate (or, with wait=1 on one machine, within ~25 s); the Telegram sync run in
// after() can take up to ~110 s (see syncTelegram).
export const maxDuration = 300;

/** wait=1: the longest an answer is held back when nothing has changed yet. */
const WAIT_MS = 25_000;

/**
 * What changed since `since` (an event number from the previous answer), for open inboxes,
 * which ask every few seconds. `since` missing or -1: just returns the current cursor.
 * Only changes to chats this user can see are included (lib/ownership.ts); "reset" goes to everyone.
 * `visible=1`: the page is in front, so this poll may also fetch new Telegram messages.
 * `wait=1` (only where GET /api/status says updates: "wait"; ignored on Vercel): when nothing is new yet,
 * the answer waits for the next change, up to WAIT_MS, so the inbox can ask again right away.
 * A member whose plan has ended gets 402 and no changes, but their lock screen still asks with visible=1 now
 * and then, so their Telegram accounts keep syncing (nothing is lost while they decide).
 */
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const locked = auth.role !== "admin" && !(await accessOf(auth)).active;
  const q = new URL(req.url).searchParams;
  const raw = q.get("since");
  const since = raw === null ? -1 : Number(raw);
  if (!Number.isSafeInteger(since) || since < -1) return Response.json({ error: "Bad since" }, { status: 400 });
  const longLived = canWaitForUpdates();
  if (q.get("visible") === "1") {
    // One machine: keep each Telegram account's connection open and listening while someone looks.
    touchTelegramLive();
    // Inboxes someone is looking at also fetch new Telegram messages (throttled to one sync every ~20 s,
    // or ~60 s while live, across all instances). Background tabs don't, which keeps traffic down.
    // In a long-lived process it starts now (a held answer would delay after() by up to WAIT_MS);
    // on Vercel it runs after the answer.
    if (longLived) void syncTelegram();
    else after(() => syncTelegram());
  }
  if (locked) return subscriptionRequired();
  // A first call (no cursor yet) only wants the cursor; the inbox loads everything itself.
  if (since < 0) {
    const u = await updatesSince(Number.MAX_SAFE_INTEGER);
    return Response.json({ cursor: u.cursor, reset: false, events: [] }, { headers: { "cache-control": "no-store" } });
  }
  const wait = q.get("wait") === "1" && longLived;
  const lang = await getLang();
  const deadline = Date.now() + WAIT_MS;
  let cursor = since;
  for (;;) {
    const u = wait ? await waitForUpdates(cursor, Math.max(0, deadline - Date.now()), req.signal) : await updatesSince(cursor);
    const visible = await visibleTo(auth, u.events.flatMap((e) => (e.type === "reset" ? [] : [e.conversation])));
    const events = u.events.filter((e) => shown(e, visible)).map((e) => localized(e, lang));
    // Only other people's changes came in: a held answer keeps waiting (from the new cursor) until it's time.
    if (!wait || u.reset || events.length || u.cursor === cursor || Date.now() >= deadline || req.signal.aborted) {
      return Response.json({ ...u, events }, { headers: { "cache-control": "no-store" } });
    }
    cursor = u.cursor;
  }
}

/** A failed message's stored (English) error, in the reader's language. */
function localized(e: InboxEvent, lang: Lang): InboxEvent {
  return e.type === "message" && e.message.error ? { ...e, message: { ...e.message, error: trPlatform(lang, e.message.error) } } : e;
}

function shown(e: InboxEvent, visible: (c: Conversation) => boolean): boolean {
  return e.type === "reset" || visible(e.conversation);
}
