import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { updatesSince } from "@/lib/events";
import { syncTelegram } from "@/lib/platforms/telegram-user";

export const dynamic = "force-dynamic";
// The answer is immediate; the Telegram sync run in after() can take up to ~110 s (see syncTelegram).
export const maxDuration = 300;

/**
 * What changed since `since` (an event number from the previous answer), for open inboxes,
 * which ask every few seconds. `since` missing or -1: just returns the current cursor.
 * `visible=1`: the page is in front, so this poll may also fetch new Telegram messages.
 */
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams;
  const raw = q.get("since");
  const since = raw === null ? -1 : Number(raw);
  if (!Number.isSafeInteger(since) || since < -1) return Response.json({ error: "Bad since" }, { status: 400 });
  // There's no live Telegram connection: inboxes someone is looking at are what fetch new Telegram
  // messages (throttled to one sync every ~20 s across all instances; it lands in a later poll).
  // Background tabs don't, which keeps function time and Telegram traffic down.
  if (q.get("visible") === "1") after(() => syncTelegram());
  const u = await updatesSince(since < 0 ? Number.MAX_SAFE_INTEGER : since);
  // A first call (no cursor yet) only wants the cursor; the inbox loads everything itself.
  return Response.json(since < 0 ? { cursor: u.cursor, reset: false, events: [] } : u, { headers: { "cache-control": "no-store" } });
}
