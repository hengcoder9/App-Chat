import { after } from "next/server";
import { requireActiveUser } from "@/lib/billing";
import { serveBuffer, serveStored } from "@/lib/files";
import { ownsTelegramAccount } from "@/lib/ownership";
import { parseDocId, telegramEmoji } from "@/lib/tg-media";
import { parseAccount } from "@/lib/tg-accounts";

// A first view fetches the emoji with the account's Telegram connection (waiting up to ~20 s for it) and
// answers from memory; storing it runs after the answer (after()).
export const maxDuration = 300;

/** A custom emoji's file never changes, so browsers may keep it. */
const IMMUTABLE = { "cache-control": "private, max-age=31536000, immutable" };

/**
 * A Telegram custom emoji (WebP, WebM or gzipped Lottie .tgs) by its document id, fetched with one of your
 * Telegram accounts (only for its owner and admins). ?id=<document id>&acct=<account>.
 */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const id = parseDocId(url.searchParams.get("id"));
  const acct = parseAccount(url.searchParams.get("acct"));
  if (!acct || !id) return new Response("Bad request", { status: 400 });
  if (!(await ownsTelegramAccount(auth, acct))) return new Response("Not found", { status: 404 });
  const m = await telegramEmoji(acct, id);
  // Not kept by the browser: the server remembers "missing" briefly itself, and it may be there next time.
  if (m === "missing" || m === "too-large") return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  if (m === "busy") return new Response("Telegram is busy. Try again in a few seconds.", { status: 503, headers: { "retry-after": "5", "cache-control": "no-store" } });
  if (m === "unavailable") return new Response("Couldn't get this emoji from Telegram right now. Try again shortly.", { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } });
  if (m.data) {
    if (m.stored) after(m.stored);
    return serveBuffer(req, m.data, m.mime, m.name, IMMUTABLE);
  }
  return serveStored(req, m.key, m.mime, m.name, IMMUTABLE);
}
