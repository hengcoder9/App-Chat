import { requireUser } from "@/lib/auth";
import { chatAvatar } from "@/lib/tg-avatars";

const INT = /^-?\d{1,20}$/;

/** A Telegram chat's photo (signed-in users only). ?peer=<chat id>&photo=<photo id>&dc=<data center>. */
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams;
  const peer = q.get("peer") ?? "";
  const photo = q.get("photo") ?? "";
  const dc = Number(q.get("dc"));
  if (!INT.test(peer) || !INT.test(photo) || !Number.isInteger(dc) || dc < 1 || dc > 10) return new Response("Bad request", { status: 400 });

  const r = await chatAvatar(peer, photo, dc);
  // No photo: a short cache, so the browser doesn't keep asking.
  if ("missing" in r) return new Response("Not found", { status: 404, headers: { "cache-control": "private, max-age=600" } });
  // Not connected yet / timeout / rate limit: don't cache, the page retries.
  if ("unavailable" in r) return new Response("Try again shortly", { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } });
  return new Response(new Uint8Array(r.data), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
