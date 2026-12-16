import { requireUser } from "@/lib/auth";
import { telegramMedia } from "@/lib/tg-media";
import { serveFile } from "@/lib/uploads";

/** A photo, video, voice message or file from your Telegram account (only for signed-in users of this app). */
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const peer = url.searchParams.get("peer") ?? "";
  const id = Number(url.searchParams.get("id"));
  if (!/^-?\d{1,20}$/.test(peer) || !Number.isSafeInteger(id) || id <= 0) return new Response("Bad request", { status: 400 });
  const m = await telegramMedia(peer, id);
  if (m === "too-large") return new Response("This file is over 50 MB. Open it in Telegram.", { status: 413 });
  if (m === "missing") return new Response("Not found", { status: 404 });
  if (m === "unavailable") return new Response("Telegram is busy. Try again shortly.", { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } });
  return serveFile(req, m.file, m.mime, m.name);
}
