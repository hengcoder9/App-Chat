import { getJson, putFile } from "./files";
import { downloadMessageMedia, TelegramBusyError } from "./platforms/telegram-user";
import { getMeta, kvGet, kvSet, setMeta } from "./store";
import { mediaKey } from "./tg-accounts";

/*
 * Photos, videos, voice messages and files from your Telegram account, stored (lib/files.ts) as
 * media/tg/[<account>/]<peer>_<message>, so each is downloaded from Telegram once. Its name and type are kept in
 * the database (meta "tg.media.info:<key>"), not in a second stored file: on Vercel Blob that saves a
 * write and a read per file, and Blob writes are the scarce kind of operation.
 * A download needs the account's Telegram connection, which only one instance may hold at a time,
 * so a request waits a little for it and otherwise answers "busy" (the player retries).
 * Same-instance requests for the same file share one download.
 */

export type MediaResult = { key: string; name: string; mime: string } | "missing" | "too-large" | "unavailable" | "busy";

const NO = "tg.media.no:";
const INFO = "tg.media.info:";
/** How long "this message has no file" / "over 50 MB" is remembered, so players don't reconnect for it. */
const NO_TTL = 10 * 60_000;

const g = globalThis as unknown as { __tgMedia?: Map<string, Promise<MediaResult>> };
const inflight = (g.__tgMedia ??= new Map());

/** Callers must pass validated values: peer and id are integers. */
export function telegramMedia(acct: string, peer: string, id: number): Promise<MediaResult> {
  const key = mediaKey(acct, peer, id);
  let p = inflight.get(key);
  if (!p) {
    p = fetchMedia(key, acct, peer, id).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

type Info = { name: string; mime: string };

/** Name and type of a stored file, or null when it isn't stored (yet). */
async function storedInfo(key: string): Promise<Info | null> {
  const raw = await getMeta(INFO + key);
  if (typeof raw === "string") {
    try {
      const info = JSON.parse(raw) as Info;
      if (info?.name && info?.mime) return info;
    } catch {
      /* unreadable: download again */
    }
  }
  // Files stored before the info moved to the database have it in a .json next to them.
  return getJson<Info>(`${key}.json`).catch(() => null);
}

async function fetchMedia(key: string, acct: string, peer: string, id: number): Promise<MediaResult> {
  const info = await storedInfo(key);
  if (info) return { key, name: info.name, mime: info.mime };
  const no = await kvGet<"missing" | "too-large">(NO + key);
  if (no) return no;

  let m: Awaited<ReturnType<typeof downloadMessageMedia>>;
  try {
    m = await downloadMessageMedia(acct, peer, id);
  } catch (e) {
    if (e instanceof TelegramBusyError) return "busy";
    // Telegram's 400s (MSG_ID_INVALID, PEER_ID_INVALID, CHANNEL_PRIVATE…): there's nothing to get.
    if ((e as { code?: unknown })?.code === 400) {
      await kvSet(NO + key, "missing", NO_TTL);
      return "missing";
    }
    console.error("[telegram account] media download failed:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
    return "unavailable";
  }
  if (m === "too-large" || !m) {
    const r = m || "missing";
    await kvSet(NO + key, r, NO_TTL);
    return r;
  }
  try {
    // The file first: stored info means the file is complete.
    await putFile(key, m.data, m.mime);
    await setMeta(INFO + key, JSON.stringify({ name: m.name, mime: m.mime }));
    return { key, name: m.name, mime: m.mime };
  } catch (e) {
    console.error("[telegram account] couldn't store media:", (e as Error).message);
    return "unavailable";
  }
}
