import { after } from "next/server";
import { requireActiveUser } from "@/lib/billing";
import { serveBuffer, serveStored } from "@/lib/files";
import { ownsTelegramAccount } from "@/lib/ownership";
import { parseDocId, telegramMedia } from "@/lib/tg-media";
import { parseAccount } from "@/lib/tg-accounts";

// A first view downloads the file from Telegram (up to 50 MB) and answers from memory; storing it runs
// after the answer (after()) within this same time: up to ~150 s for Telegram plus the upload to storage.
export const maxDuration = 300;

/** A message's file never changes for the same account, chat, message and size, so browsers may keep it. */
const IMMUTABLE = { "cache-control": "private, max-age=31536000, immutable" };

/**
 * A photo, video, voice message or file from a Telegram account (only for its owner and admins).
 * `size=chat`: a photo at chat size (~800 px) instead of the original; other files ignore it.
 * `sticker=<document id>`: the message is that sticker; its file is stored once for every message with it.
 */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const peer = url.searchParams.get("peer") ?? "";
  const id = Number(url.searchParams.get("id"));
  const acct = parseAccount(url.searchParams.get("acct"));
  const size = url.searchParams.get("size") === "chat" ? "chat" : undefined;
  // A malformed sticker id is ignored: the file is then fetched (and stored) for this message alone.
  const sticker = parseDocId(url.searchParams.get("sticker")) ?? undefined;
  if (!acct || !/^-?\d{1,20}$/.test(peer) || !Number.isSafeInteger(id) || id <= 0) return new Response("Bad request", { status: 400 });
  if (!(await ownsTelegramAccount(auth, acct))) return new Response("Not found", { status: 404 });
  const m = await telegramMedia(acct, peer, id, size, sticker);
  if (m === "too-large") return new Response("This file is over 50 MB. Open it in Telegram.", { status: 413 });
  if (m === "missing") return new Response("Not found", { status: 404 });
  if (m === "busy") return new Response("Telegram is busy. Try again in a few seconds.", { status: 503, headers: { "retry-after": "5", "cache-control": "no-store" } });
  if (m === "unavailable") return new Response("Couldn't get this file from Telegram right now. Try again shortly.", { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } });
  if (m.data) {
    // Every request sharing this download keeps the function alive until the one upload is done.
    if (m.stored) after(m.stored);
    return serveBuffer(req, m.data, m.mime, m.name, IMMUTABLE);
  }
  return serveStored(req, m.key, m.mime, m.name, IMMUTABLE);
}
