import fs from "node:fs/promises";
import path from "node:path";
import { downloadChatPhoto } from "./platforms/telegram-user";
import { getConversation } from "./store";

/*
 * Telegram chat photos, cached on disk as data/avatars/tg/<peer>_<photo>.jpg.
 * A chat's photo id is in its URL, so a cached file never goes stale: a new photo means a new file.
 * Downloads are de-duplicated and limited to a few at a time, so opening a long chat list doesn't
 * fire dozens of Telegram requests at once (that would risk FLOOD_WAIT on your account).
 *
 * "missing" (Telegram says there is no such photo) is remembered for 10 minutes;
 * "unavailable" (not connected yet, timeout, network, flood wait) only for 30 seconds, so it is retried.
 */

export type AvatarResult = { data: Buffer } | { missing: true } | { unavailable: true };

const DIR = path.join(process.cwd(), "data", "avatars", "tg");
const MAX_PARALLEL = 3;
const MISS_TTL = 10 * 60_000;
const RETRY_AFTER = 30_000;
/** How long one download may take (peer lookup + download), counted once it has a slot. */
const DEADLINE = 25_000;
/** How long a browser request waits; a download still running after that finishes (and is cached) in the background. */
const WAIT = 30_000;
/** A timed-out Telegram call keeps running; its slot is held until it ends, but no longer than this. */
const SLOT_CAP = 120_000;

interface AvatarState {
  inflight: Map<string, Promise<AvatarResult>>;
  misses: Map<string, { until: number; missing: boolean }>;
  running: number;
  queue: (() => void)[];
}
const g = globalThis as unknown as { __tgAvatar?: AvatarState };
const st: AvatarState = (g.__tgAvatar ??= { inflight: new Map(), misses: new Map(), running: 0, queue: [] });

/** Runs fn when one of MAX_PARALLEL slots is free; the slot stays taken until fn's promise really settles. */
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  // A finished task hands its slot straight to the next one in the queue, so `running` never overshoots.
  if (st.running >= MAX_PARALLEL) await new Promise<void>((resolve) => st.queue.push(resolve));
  else st.running++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(cap);
    const next = st.queue.shift();
    if (next) next();
    else st.running--;
  };
  const cap = setTimeout(release, SLOT_CAP);
  const raw = Promise.resolve().then(fn);
  raw.then(release, release);
  return raw;
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Telegram's 400 errors (PHOTO_INVALID, CHANNEL_PRIVATE, PEER_ID_INVALID…) mean the photo can't be had. */
const isMissing = (e: unknown) => (e as { code?: unknown })?.code === 400;

async function saveToDisk(peer: string, photo: string, data: Buffer) {
  try {
    await fs.mkdir(DIR, { recursive: true });
    await fs.writeFile(path.join(DIR, `${peer}_${photo}.jpg`), data);
    // Drop this chat's older photos, but only when this one is the chat's current photo
    // (a stale tab asking for an old photo must not delete the new one).
    if (!getConversation(`telegram:u${peer}`)?.avatarUrl?.includes(`&photo=${photo}&`)) return;
    for (const f of await fs.readdir(DIR)) {
      if (f.startsWith(`${peer}_`) && f !== `${peer}_${photo}.jpg`) await fs.unlink(path.join(DIR, f)).catch(() => {});
    }
  } catch (e) {
    console.error("[telegram account] couldn't cache a chat photo:", (e as Error).message); // still served from memory
  }
}

/** Callers must pass validated values: peer and photo are integers, dc is a small integer. */
export function chatAvatar(peer: string, photo: string, dc: number): Promise<AvatarResult> {
  const key = `${peer}_${photo}`;
  const now = Date.now();
  const miss = st.misses.get(key);
  if (miss && now < miss.until) return Promise.resolve(miss.missing ? { missing: true } : { unavailable: true });
  if (miss) st.misses.delete(key);

  let p = st.inflight.get(key);
  if (!p) {
    p = (async (): Promise<AvatarResult> => {
      const cached = await fs.readFile(path.join(DIR, `${key}.jpg`)).catch(() => null);
      if (cached?.length) return { data: cached };
      let data: Buffer | null;
      try {
        data = await limited(() => withDeadline(downloadChatPhoto(peer, photo, dc), DEADLINE));
      } catch (e) {
        const missing = isMissing(e);
        if (!missing) console.error("[telegram account] chat photo not available yet:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
        st.misses.set(key, { until: Date.now() + (missing ? MISS_TTL : RETRY_AFTER), missing });
        return missing ? { missing: true } : { unavailable: true };
      }
      if (!data) {
        st.misses.set(key, { until: Date.now() + MISS_TTL, missing: true });
        return { missing: true };
      }
      await saveToDisk(peer, photo, data);
      return { data };
    })().finally(() => st.inflight.delete(key));
    st.inflight.set(key, p);
  }
  // Same-photo requests share one download (it stays in `inflight` while queued), so retries don't pile up.
  let timer: NodeJS.Timeout | undefined;
  const wait = new Promise<AvatarResult>((resolve) => {
    timer = setTimeout(() => resolve({ unavailable: true }), WAIT);
  });
  return Promise.race([p, wait]).finally(() => clearTimeout(timer));
}
