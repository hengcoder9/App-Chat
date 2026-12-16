import fs from "node:fs/promises";
import path from "node:path";
import { downloadChatPhoto } from "./platforms/telegram-user";

/*
 * Telegram chat photos, cached on disk as data/avatars/tg/<peer>_<photo>.jpg.
 * A chat's photo id is in its URL, so a cached file never goes stale: a new photo means a new file.
 * Downloads are de-duplicated and limited to a few at a time, so opening a long chat list doesn't
 * fire dozens of Telegram requests at once (that would risk FLOOD_WAIT on your account).
 */

const DIR = path.join(process.cwd(), "data", "avatars", "tg");
const MAX_PARALLEL = 3;
const MISS_TTL = 10 * 60_000;

interface AvatarState {
  inflight: Map<string, Promise<Buffer | null>>;
  misses: Map<string, number>;
  running: number;
  queue: (() => void)[];
}
const g = globalThis as unknown as { __tgAvatar?: AvatarState };
const st: AvatarState = (g.__tgAvatar ??= { inflight: new Map(), misses: new Map(), running: 0, queue: [] });

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  // A finished task hands its slot straight to the next one in the queue, so `running` never overshoots.
  if (st.running >= MAX_PARALLEL) await new Promise<void>((resolve) => st.queue.push(resolve));
  else st.running++;
  try {
    return await fn();
  } finally {
    const next = st.queue.shift();
    if (next) next();
    else st.running--;
  }
}

/** Callers must pass validated values: peer and photo are integers, dc is a small integer. */
export function chatAvatar(peer: string, photo: string, dc: number): Promise<Buffer | null> {
  const key = `${peer}_${photo}`;
  const file = path.join(DIR, `${key}.jpg`);
  const missAt = st.misses.get(key);
  if (missAt && Date.now() - missAt < MISS_TTL) return Promise.resolve(null);

  let p = st.inflight.get(key);
  if (!p) {
    p = (async () => {
      const cached = await fs.readFile(file).catch(() => null);
      if (cached?.length) return cached;
      const data = await limited(() => downloadChatPhoto(peer, photo, dc)).catch((e: unknown) => {
        console.error("[telegram account] chat photo failed:", (e as { errorMessage?: string; message?: string })?.errorMessage ?? (e as Error)?.message);
        return null;
      });
      if (!data) {
        st.misses.set(key, Date.now());
        return null;
      }
      await fs.mkdir(DIR, { recursive: true });
      await fs.writeFile(file, data);
      // Drop this chat's older photos.
      const prefix = `${peer}_`;
      for (const f of await fs.readdir(DIR).catch(() => [] as string[])) {
        if (f.startsWith(prefix) && f !== `${key}.jpg`) await fs.unlink(path.join(DIR, f)).catch(() => {});
      }
      return data;
    })().finally(() => st.inflight.delete(key));
    st.inflight.set(key, p);
  }
  return p;
}
