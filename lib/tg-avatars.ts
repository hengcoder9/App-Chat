import { deleteFile, putFile, serveStored } from "./files";
import { deleteMeta, getConversation, getMeta, kvGet, kvSet, metaWithPrefix, setMeta } from "./store";
import { tgConvId, tgKeys } from "./tg-accounts";

/*
 * Telegram chat photos, stored (lib/files.ts) as avatars/tg/<peer>_<photo>.jpg.
 * A chat's photo id is in its URL, so a stored photo never goes stale: a new photo means a new file.
 *
 * Serverless: a browser request can't open its own Telegram connection for every photo in a chat list
 * (dozens of cold connects, flood risk, one account key shared by many instances). So a request for a
 * photo we don't have yet only records it as wanted; the next Telegram sync (lib/platforms/telegram-user.ts),
 * which is connected anyway, downloads a batch of wanted photos. Meanwhile the browser shows initials
 * and asks again a minute later.
 *
 * "missing" (Telegram says there is no such photo, or the download failed) is remembered for 10 minutes.
 */

/** Wanted photos are queued per account (meta "tg.wantAvatar[@acct]:<peer>_<photo>" = data center): only that account can download them. */
const want = (acct: string) => tgKeys(acct).want;
const MISSING = "tg.avatarMissing:";
const MISS_TTL = 10 * 60_000;

export const avatarKey = (peer: string, photo: string) => `avatars/tg/${peer}_${photo}.jpg`;

const IMMUTABLE = { "cache-control": "private, max-age=31536000, immutable" };

/** Telegram's data centers are 1-5. A wrong one would make the download loop forever, so anything else is refused. */
const validDc = (dc: number) => Number.isInteger(dc) && dc >= 1 && dc <= 5;

/**
 * Serves a stored chat photo, or null when we don't have it (then it's recorded as wanted, unless
 * Telegram said it doesn't exist: `missing`). Callers must pass validated values: integers.
 * Only the chat's current photo is ever wanted, with the data center stored with the chat (not the one
 * in the request), so a made-up URL can't make the sync download something else.
 */
export async function chatAvatar(req: Request, acct: string, peer: string, photo: string): Promise<Response | "missing" | "pending"> {
  const res = await serveStored(req, avatarKey(peer, photo), "image/jpeg", `${peer}_${photo}.jpg`, IMMUTABLE);
  if (res.ok) return res;
  const key = `${peer}_${photo}`;
  if (await kvGet(MISSING + key)) return "missing";
  // Only write when it's new: a chat list asks for many photos at once, again and again.
  if ((await getMeta(want(acct) + key)) != null) return "pending";
  const url = (await getConversation(tgConvId(acct, peer)))?.avatarUrl ?? "";
  const m = /[?&]photo=(\d+)&dc=(\d+)/.exec(url);
  // Not this chat's photo (an old URL from before it changed, or no such chat): nothing to fetch.
  if (!m || m[1] !== photo || !validDc(Number(m[2]))) return "missing";
  await setMeta(want(acct) + key, Number(m[2]));
  return "pending";
}

/** Photos browsers asked for that we haven't downloaded yet (up to `limit`). Bad entries are dropped. */
export async function wantedAvatars(acct: string, limit: number): Promise<{ peer: string; photo: string; dc: number }[]> {
  const out: { peer: string; photo: string; dc: number }[] = [];
  const WANT = want(acct);
  for (const [k, dc] of Object.entries(await metaWithPrefix(WANT))) {
    const m = /^(-?\d+)_(\d+)$/.exec(k.slice(WANT.length));
    if (!m || !validDc(Number(dc))) {
      await deleteMeta(k);
      continue;
    }
    out.push({ peer: m[1], photo: m[2], dc: Number(dc) });
    if (out.length >= limit) break;
  }
  return out;
}

export async function storeAvatar(acct: string, peer: string, photo: string, data: Buffer) {
  await putFile(avatarKey(peer, photo), data, "image/jpeg");
  await deleteMeta(`${want(acct)}${peer}_${photo}`);
}

/** Telegram has no bytes for this photo (or won't give them, or the download failed): stop asking for 10 minutes. */
export async function avatarMissing(acct: string, peer: string, photo: string) {
  await kvSet(`${MISSING}${peer}_${photo}`, 1, MISS_TTL);
  await deleteMeta(`${want(acct)}${peer}_${photo}`);
}

/** A chat changed its photo: drop the old stored file (a new photo has a new key). */
export async function dropAvatar(acct: string, peer: string, photo: string) {
  await deleteFile(avatarKey(peer, photo));
  await deleteMeta(`${want(acct)}${peer}_${photo}`);
}
