import fs from "node:fs/promises";
import path from "node:path";
import { downloadMessageMedia } from "./platforms/telegram-user";

/*
 * Photos, videos, voice messages and files from your Telegram account, cached on disk as
 * data/media/tg/<peer>_<message> (+ .json with name and type), so each is downloaded from Telegram once.
 * Downloads are de-duplicated and at most two run at a time (each holds up to 50 MB in memory).
 * The cache is kept under MAX_CACHE bytes by deleting the least recently used files.
 */

export type MediaResult = { file: string; name: string; mime: string } | "missing" | "too-large" | "unavailable";

const DIR = path.join(process.cwd(), "data", "media", "tg");
const MAX_PARALLEL = 2;
/** How long one download may take once it has a slot. */
const DEADLINE = 120_000;
/** A timed-out Telegram call keeps running; its slot is held until it ends, but no longer than this. */
const SLOT_CAP = 5 * 60_000;
const MAX_CACHE = 1024 * 1024 * 1024;

interface MediaState {
  inflight: Map<string, Promise<MediaResult>>;
  running: number;
  queue: (() => void)[];
}
const g = globalThis as unknown as { __tgMedia?: MediaState };
const st: MediaState = (g.__tgMedia ??= { inflight: new Map(), running: 0, queue: [] });

async function limited<T>(fn: () => Promise<T>): Promise<T> {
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

async function cached(key: string): Promise<{ file: string; name: string; mime: string } | null> {
  try {
    const meta = JSON.parse(await fs.readFile(path.join(DIR, `${key}.json`), "utf8")) as { name: string; mime: string };
    const file = path.join(DIR, key);
    const now = new Date();
    await fs.utimes(file, now, now); // "recently used", for the cache clean-up
    return { file, name: meta.name, mime: meta.mime };
  } catch {
    return null;
  }
}

/** Deletes the least recently used files until the cache is under MAX_CACHE. */
async function prune() {
  const files = await Promise.all(
    (await fs.readdir(DIR)).filter((f) => !f.endsWith(".json")).map(async (f) => ({ f, s: await fs.stat(path.join(DIR, f)).catch(() => null) })),
  );
  const live = files.filter((x) => x.s).sort((a, b) => b.s!.mtimeMs - a.s!.mtimeMs);
  let total = 0;
  for (const { f, s } of live) {
    total += s!.size;
    if (total <= MAX_CACHE) continue;
    await fs.unlink(path.join(DIR, f)).catch(() => {});
    await fs.unlink(path.join(DIR, `${f}.json`)).catch(() => {});
  }
}

/** Callers must pass validated values: peer and id are integers. */
export function telegramMedia(peer: string, id: number): Promise<MediaResult> {
  const key = `${peer}_${id}`;
  let p = st.inflight.get(key);
  if (!p) {
    p = (async (): Promise<MediaResult> => {
      const hit = await cached(key);
      if (hit) return hit;
      let m: Awaited<ReturnType<typeof downloadMessageMedia>>;
      try {
        m = await limited(() => withDeadline(downloadMessageMedia(peer, id), DEADLINE));
      } catch (e) {
        // Telegram's 400s (MSG_ID_INVALID, PEER_ID_INVALID, CHANNEL_PRIVATE…): there's nothing to get.
        if ((e as { code?: unknown })?.code === 400) return "missing";
        console.error("[telegram account] media download failed:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
        return "unavailable";
      }
      if (m === "too-large") return m;
      if (!m) return "missing";
      try {
        await fs.mkdir(DIR, { recursive: true });
        await fs.writeFile(path.join(DIR, key), m.data);
        await fs.writeFile(path.join(DIR, `${key}.json`), JSON.stringify({ name: m.name, mime: m.mime }));
        void prune().catch(() => {});
        return { file: path.join(DIR, key), name: m.name, mime: m.mime };
      } catch (e) {
        console.error("[telegram account] couldn't cache media:", (e as Error).message);
        return "unavailable";
      }
    })().finally(() => st.inflight.delete(key));
    st.inflight.set(key, p);
  }
  return p;
}
