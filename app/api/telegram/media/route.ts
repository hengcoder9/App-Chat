import { requireUser } from "@/lib/auth";
import { downloadPhoto } from "@/lib/platforms/telegram-user";

/** Streams a photo from your Telegram account (only for signed-in users of this app). */
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const peer = url.searchParams.get("peer") ?? "";
  const id = Number(url.searchParams.get("id"));
  if (!/^-?\d+$/.test(peer) || !Number.isInteger(id)) return new Response("Bad request", { status: 400 });
  try {
    const data = await downloadPhoto(peer, id);
    if (!data) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(data), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
