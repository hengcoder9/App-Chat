import { requireActiveUser } from "@/lib/billing";
import { serveStored } from "@/lib/files";
import { ownsTelegramAccount } from "@/lib/ownership";
import { telegramMedia } from "@/lib/tg-media";
import { parseAccount } from "@/lib/tg-accounts";

// A first view downloads the file from Telegram (up to 50 MB) and stores it before serving it:
// up to ~150 s for Telegram (see downloadMessageMedia) plus the upload to storage.
export const maxDuration = 300;

/** A photo, video, voice message or file from a Telegram account (only for its owner and admins). */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const peer = url.searchParams.get("peer") ?? "";
  const id = Number(url.searchParams.get("id"));
  const acct = parseAccount(url.searchParams.get("acct"));
  if (!acct || !/^-?\d{1,20}$/.test(peer) || !Number.isSafeInteger(id) || id <= 0) return new Response("Bad request", { status: 400 });
  if (!(await ownsTelegramAccount(auth, acct))) return new Response("Not found", { status: 404 });
  const m = await telegramMedia(acct, peer, id);
  if (m === "too-large") return new Response("This file is over 50 MB. Open it in Telegram.", { status: 413 });
  if (m === "missing") return new Response("Not found", { status: 404 });
  if (m === "busy") return new Response("Telegram is busy. Try again in a few seconds.", { status: 503, headers: { "retry-after": "5", "cache-control": "no-store" } });
  if (m === "unavailable") return new Response("Couldn't get this file from Telegram right now. Try again shortly.", { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } });
  return serveStored(req, m.key, m.mime, m.name);
}
