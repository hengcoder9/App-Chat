import { after } from "next/server";
import { requireActiveUser } from "@/lib/billing";
import { ownsTelegramAccount } from "@/lib/ownership";
import { syncTelegram } from "@/lib/platforms/telegram-user";
import { chatAvatar } from "@/lib/tg-avatars";
import { parseAccount } from "@/lib/tg-accounts";

// A missing photo nudges a Telegram sync in after(): up to ~110 s (see syncTelegram).
export const maxDuration = 300;

const INT = /^-?\d{1,20}$/;

/** A Telegram chat's photo (the account's owner and admins only). ?peer=<chat id>&photo=<photo id>&dc=<data center>. */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams;
  const peer = q.get("peer") ?? "";
  const photo = q.get("photo") ?? "";
  const dc = Number(q.get("dc"));
  const acct = parseAccount(q.get("acct"));
  // Telegram's data centers are 1-5. The download uses the one stored with the chat, not this one.
  if (!acct || !INT.test(peer) || !INT.test(photo) || !Number.isInteger(dc) || dc < 1 || dc > 5) return new Response("Bad request", { status: 400 });
  if (!(await ownsTelegramAccount(auth, acct))) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

  const r = await chatAvatar(req, acct, peer, photo);
  // No photo on Telegram: cache the "no" for a while, the page shows initials.
  if (r === "missing") return new Response("Not found", { status: 404, headers: { "cache-control": "private, max-age=600" } });
  if (r === "pending") {
    // Not downloaded yet: the next sync fetches it (nudge one now; it skips itself if one ran recently).
    // A short cache, so the page shows initials now and asks again in a minute.
    after(() => syncTelegram());
    return new Response("Not yet", { status: 404, headers: { "cache-control": "private, max-age=60" } });
  }
  return r;
}
