import { after } from "next/server";
import { putFile, serveStored } from "./files";
import { getMeta, kvGet, kvSet, setMeta } from "./store";

/*
 * Messenger contacts' profile photos, kept in the app's file storage as avatars/fb/<psid>.jpg.
 *
 * Facebook's profile_pic links are signed and expire after a few days, so the inbox never shows them
 * directly: every Messenger chat points at /api/messenger/avatar, which serves our copy. The first request
 * fetches the photo from Facebook; the copy is refreshed in the background every two weeks.
 *
 * Facebook only shares a customer's photo when the Meta app has "Business Asset User Profile Access"
 * with advanced access (App Review, app published). Until then it refuses (#3), which is remembered for
 * a while so we don't ask on every request; the inbox shows initials meanwhile.
 */

const MISSING = "fb.avatarMissing:";
/** Facebook said no (no photo, no permission): ask again in a few hours. */
const NONE_TTL = 6 * 60 * 60_000;
/** Something failed on the way (network, rate limit, storage): try again soon. */
const RETRY_TTL = 2 * 60_000;
const FETCHED_AT = "fb.avatarAt:";
const REFRESH_AFTER = 14 * 24 * 60 * 60_000;
const MAX_BYTES = 2 * 1024 * 1024;

/** Graph error codes that won't change by asking again soon: permission (3, 10, 200-299) or unknown person (100). */
const lasting = (e: unknown) => {
  // A FacebookError (lib/platforms/messenger.ts), checked by name: importing it would make the two modules import each other.
  const { name, code } = e as { name?: string; code?: number };
  return name === "FacebookError" && typeof code === "number" && (code === 3 || code === 10 || code === 100 || (code >= 200 && code < 300));
};

/** Page-scoped ids and Page ids are numeric. */
export const validFbId = (v: string | null | undefined): v is string => Boolean(v && /^\d{1,25}$/.test(v));

export const fbAvatarUrl = (pageId: string, psid: string) => `/api/messenger/avatar?page=${pageId}&id=${psid}`;

const key = (psid: string) => `avatars/fb/${psid}.jpg`;

const g = globalThis as unknown as { __fbPhotoRefusalLogged?: boolean };

const CACHE = { "cache-control": "private, max-age=86400" };

/** Only Facebook's own image hosts: the URL comes from the Graph API, but never fetch anything else. */
function facebookImageUrl(u: string | undefined): URL | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    const host = url.hostname.toLowerCase();
    const ok = url.protocol === "https:" && [".fbcdn.net", ".facebook.com", ".fbsbx.com"].some((d) => host.endsWith(d));
    return ok ? url : null;
  } catch {
    return null;
  }
}

type Fetched = "ok" | "none" | "retry";

/** Downloads the photo Facebook gives for this person and stores it. */
async function fetchAndStore(psid: string, lookup: () => Promise<string | undefined>): Promise<Fetched> {
  let pic: string | undefined;
  try {
    pic = await lookup();
  } catch (e) {
    if (!lasting(e)) {
      console.error(`[messenger] profile photo of ${psid} unavailable:`, (e as Error).message);
      return "retry";
    }
    // Expected until Meta grants the app advanced access: say so once per instance, not once per contact.
    if (!g.__fbPhotoRefusalLogged) {
      g.__fbPhotoRefusalLogged = true;
      console.warn("[messenger] Facebook doesn't share contacts' profile photos with this app yet (needs advanced access via Meta App Review):", (e as Error).message);
    }
    return "none";
  }
  const url = facebookImageUrl(pic);
  if (!url) return "none";
  let data: Buffer;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (r.status === 403 || r.status === 404 || r.status === 410) return "none";
    if (!r.ok) return "retry";
    if (!(r.headers.get("content-type") ?? "").startsWith("image/")) return "none";
    if (Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) return "none";
    data = Buffer.from(await r.arrayBuffer());
    if (!data.length || data.length > MAX_BYTES) return "none";
  } catch (e) {
    console.error(`[messenger] downloading the profile photo of ${psid} failed:`, (e as Error).message);
    return "retry";
  }
  try {
    await putFile(key(psid), data, "image/jpeg");
    await setMeta(FETCHED_AT + psid, Date.now());
    return "ok";
  } catch (e) {
    console.error(`[messenger] storing the profile photo of ${psid} failed:`, (e as Error).message);
    return "retry";
  }
}

/**
 * Serves a contact's photo: our stored copy (refreshed in the background when old), else fetched now.
 * "none": Facebook has none for us (answer 404, the inbox shows initials); "retry": try again shortly (503).
 * `lookup` asks Facebook for the current profile_pic link (with the Page's token).
 */
export async function messengerAvatar(req: Request, psid: string, lookup: () => Promise<string | undefined>): Promise<Response | "none" | "retry"> {
  const stored = await serveStored(req, key(psid), "image/jpeg", `${psid}.jpg`, CACHE);
  // Anything but "not stored" (the photo, a range answer, a storage error) is passed on as it is:
  // a storage hiccup must not make a stored photo look missing.
  if (stored.status !== 404) {
    if (stored.ok) {
      const at = Number((await getMeta(FETCHED_AT + psid)) ?? 0);
      if (Date.now() - at > REFRESH_AFTER) {
        // Claim the refresh first, so many requests for the same photo start only one.
        await setMeta(FETCHED_AT + psid, Date.now());
        after(() => fetchAndStore(psid, lookup).then(() => undefined));
      }
    }
    return stored;
  }
  const known = await kvGet<Fetched>(MISSING + psid);
  if (known === "none" || known === "retry") return known;
  const got = await fetchAndStore(psid, lookup);
  if (got !== "ok") {
    await kvSet(MISSING + psid, got, got === "none" ? NONE_TTL : RETRY_TTL);
    return got;
  }
  return serveStored(req, key(psid), "image/jpeg", `${psid}.jpg`, CACHE);
}
