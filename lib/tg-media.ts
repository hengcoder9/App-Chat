import { getJson, putFile } from "./files";
import { downloadCustomEmoji, downloadMessageMedia, downloadStickerFile, TelegramBusyError } from "./platforms/telegram-user";
import { getMeta, kvDel, kvGet, kvSet, setMeta } from "./store";
import { mediaKey } from "./tg-accounts";

/*
 * Photos, videos, voice messages and files from your Telegram account, stored (lib/files.ts) as
 * media/tg/[<account>/]<peer>_<message>, so each is downloaded from Telegram once. Its name and type are kept in
 * the database (meta "tg.media.info:<key>"), not in a second stored file: on Vercel Blob that saves a
 * write and a read per file, and Blob writes are the scarce kind of operation.
 * Photos in the chat use a medium size (key + "_m"); the full-screen viewer asks for the original. Nothing is
 * fetched ahead: a file is downloaded (and written to storage once) only when someone opens it.
 * A download needs the account's Telegram connection, which only one instance may hold at a time,
 * so a request waits a little for it and otherwise answers "busy" (the player retries).
 * A fresh download is answered from memory while it's being stored (`data` + `stored`); same-instance
 * requests for the same file share that one download until it's stored, and other instances see a
 * short "storing" marker and wait for the stored copy instead of downloading and writing it again.
 * Stickers asked for with their document id are stored once per sticker (media/tg/stickers/<document id>), shared
 * by every message (and account) that has it; custom emoji in message text likewise (media/tg/emoji/<document id>).
 * The composer's sticker picker shows (and sends) stickers under that same key, so a sticker is stored once
 * whether it was received, sent or only seen in the picker (telegramStickerFile).
 */

export type MediaResult =
  | {
      key: string;
      name: string;
      mime: string;
      /** Just downloaded: serve these bytes; the copy in storage may not be there yet. */
      data?: Buffer;
      /** Settles once the file and its info are stored (never rejects): keep the function alive for it. */
      stored?: Promise<void>;
    }
  | "missing"
  | "too-large"
  | "unavailable"
  | "busy";

export type MediaSize = "chat";

const NO = "tg.media.no:";
const INFO = "tg.media.info:";
/** How long "this message has no file" / "over 50 MB" is remembered, so players don't reconnect for it. */
const NO_TTL = 10 * 60_000;
/** Stored key suffix of a photo's chat size. */
const CHAT = "_m";
/** Set while a fresh download is being stored (the browser's follow-up Range requests may reach another instance). */
const STORING = "tg.media.storing:";
const STORING_TTL = 2 * 60_000;
/** How long a request waits for another instance's copy to be stored before downloading it itself. */
const STORE_WAIT_MS = 10_000;

const g = globalThis as unknown as { __tgMedia?: Map<string, Promise<MediaResult>> };
const inflight: Map<string, Promise<MediaResult>> = (g.__tgMedia ??= new Map());
/** The message (account:peer:id) whose request started a sticker's shared download. */
const stickerFrom = new WeakMap<Promise<MediaResult>, string>();

/** Where a sticker's file is stored (shared by every message with it), and a custom emoji's. */
const STICKERS = "media/tg/stickers/";
const EMOJI = "media/tg/emoji/";

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/**
 * A valid Telegram document id (a sticker's or custom emoji's) from a request, or null: a signed 64-bit integer
 * written the way Telegram's ids print (no leading zeros, no "-0"), so it matches the document's own id and one
 * bad id can't break a request for several.
 */
export function parseDocId(v: string | null | undefined): string | null {
  if (!v || !/^(0|-?[1-9]\d{0,18})$/.test(v)) return null;
  const n = BigInt(v);
  return n >= INT64_MIN && n <= INT64_MAX ? v : null;
}

/**
 * Callers must pass validated values: peer and id are integers, sticker (parseDocId) a document id.
 * With `sticker`, the message must be that sticker (checked on download): its file is stored once for all messages.
 */
export function telegramMedia(acct: string, peer: string, id: number, size?: MediaSize, sticker?: string): Promise<MediaResult> {
  if (sticker) {
    const key = STICKERS + sticker;
    const from = `${acct}:${peer}:${id}`;
    const running = inflight.get(key);
    // One download in this instance for every message showing this sticker at once. Only its file is shared:
    // "missing", "busy"… was about the message (and account) that started it, so another one asks for itself.
    if (running && stickerFrom.get(running) !== from) {
      return running.then((r) => (typeof r === "object" ? r : fetchMedia(key, key, acct, peer, id, undefined, sticker)));
    }
    const p = shared(key, () => fetchMedia(key, key, acct, peer, id, undefined, sticker));
    if (!running) stickerFrom.set(p, from);
    return p;
  }
  const full = mediaKey(acct, peer, id);
  const want = size === "chat" ? full + CHAT : full;
  const own = () => shared(want, () => fetchMedia(full, want, acct, peer, id, size));
  if (inflight.has(want)) return own();
  // The original in flight is just as good for the chat (as a stored original is).
  if (size === "chat") return inflight.get(full) ?? own();
  // A chat-size request may be getting the original (a small photo, or not a photo): join it when it does.
  const chat = inflight.get(full + CHAT);
  return chat ? chat.then((r) => (typeof r !== "object" || r.key === full ? r : own())) : own();
}

/** One download per key in this instance; kept until the file is stored, not just downloaded. */
function shared(key: string, run: () => Promise<MediaResult>): Promise<MediaResult> {
  let p = inflight.get(key);
  if (!p) {
    const mine = run();
    p = mine;
    inflight.set(key, mine);
    // A request in between is served from memory instead of finding no stored copy and downloading
    // (and writing) it again.
    const done = () => {
      if (inflight.get(key) === mine) inflight.delete(key);
    };
    mine.then((r) => (typeof r === "object" && r.stored ? r.stored : undefined)).then(done, done);
  }
  return p;
}

type Info = { name: string; mime: string };

/** Name and type of a stored file from the database, or null when it isn't stored (yet). */
async function infoMeta(key: string): Promise<Info | null> {
  const raw = await getMeta(INFO + key);
  if (typeof raw !== "string") return null;
  try {
    const info = JSON.parse(raw) as Info;
    if (info?.name && info?.mime) return info;
  } catch {
    /* unreadable: download again */
  }
  return null;
}

/** Name and type of a stored original, or null when it isn't stored (yet). */
async function storedInfo(key: string): Promise<Info | null> {
  const info = await infoMeta(key);
  if (info) return info;
  // Files stored before the info moved to the database have it in a .json next to them.
  return getJson<Info>(`${key}.json`).catch(() => null);
}

/** Writes the file, then its info (stored info means the file is complete). Failures are logged: the next view downloads again. */
async function store(key: string, m: { data: Buffer; name: string; mime: string }): Promise<void> {
  try {
    // Another instance may have stored it meanwhile (both downloaded at once): a database read is far
    // cheaper than a second Blob write.
    if (await infoMeta(key)) return;
    await putFile(key, m.data, m.mime);
    await setMeta(INFO + key, JSON.stringify({ name: m.name, mime: m.mime }));
  } catch (e) {
    console.error("[telegram account] couldn't store media:", (e as Error).message);
  } finally {
    await kvDel(STORING + key).catch(() => {});
  }
}

/**
 * When another instance is storing one of these keys (it just answered from memory), waits briefly for its
 * stored copy. Null when nobody is storing, or it took too long or failed: then download as usual.
 */
async function storedSoon(keys: string[]): Promise<{ key: string; name: string; mime: string } | null> {
  const storing = async () => (await Promise.all(keys.map((k) => kvGet(STORING + k).catch(() => undefined)))).some(Boolean);
  if (!(await storing())) return null;
  const until = Date.now() + STORE_WAIT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500));
    for (const key of keys) {
      const info = await infoMeta(key);
      if (info) return { key, ...info };
    }
    // Marker gone without info: that store failed.
    if (!(await storing())) return null;
  }
  return null;
}

async function fetchMedia(full: string, want: string, acct: string, peer: string, id: number, size?: MediaSize, sticker?: string): Promise<MediaResult> {
  // "No file" is remembered per message: a sticker's message may be gone while others with it are fine.
  const noKey = NO + (sticker ? `${mediaKey(acct, peer, id)}_s${sticker}` : want);
  if (sticker) {
    // Sticker keys are new: their info was never in a storage sidecar, so only the database is asked.
    const info = await infoMeta(full);
    if (info) return { key: full, ...info };
  } else if (size === "chat") {
    // Only messages received since sizes are recorded ask for a chat size (Attachments.tsx), and their files
    // never had a .json sidecar: only the database is asked (no extra storage read).
    const chat = await infoMeta(want);
    if (chat) return { key: want, ...chat };
    // The original is already stored (opened full screen, or the photo is small): just as good, and no download.
    const orig = await infoMeta(full);
    if (orig) return { key: full, ...orig };
  } else {
    const info = await storedInfo(full);
    if (info) return { key: full, name: info.name, mime: info.mime };
  }
  const no = await kvGet<"missing" | "too-large">(noKey);
  if (no) return no;
  const soon = await storedSoon(size === "chat" ? [want, full] : [full]);
  if (soon) return soon;

  let m: Awaited<ReturnType<typeof downloadMessageMedia>>;
  try {
    m = await downloadMessageMedia(acct, peer, id, size, sticker);
  } catch (e) {
    if (e instanceof TelegramBusyError) return "busy";
    // Telegram's 400s (MSG_ID_INVALID, PEER_ID_INVALID, CHANNEL_PRIVATE…): there's nothing to get.
    if ((e as { code?: unknown })?.code === 400) {
      await kvSet(noKey, "missing", NO_TTL);
      return "missing";
    }
    console.error("[telegram account] media download failed:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
    return "unavailable";
  }
  if (m === "too-large" || !m) {
    const r = m || "missing";
    await kvSet(noKey, r, NO_TTL);
    return r;
  }
  // The original came back (not a photo, or already about chat size): store it as the original, so the
  // viewer finds it too and it's written once.
  const key = m.full ? full : want;
  // Before the answer goes out: the browser's next Range request may reach another instance.
  await kvSet(STORING + key, 1, STORING_TTL).catch(() => {});
  return { key, name: m.name, mime: m.mime, data: m.data, stored: store(key, m) };
}

/* ---------- custom emoji ---------- */

/** Custom emoji asked for within this many ms (by one account) are fetched with one Telegram request. */
const EMOJI_BATCH_MS = 40;
const EMOJI_BATCH_MAX = 50;

type EmojiFiles = Awaited<ReturnType<typeof downloadCustomEmoji>>;
type EmojiBatch = { ids: Set<string>; run: Promise<EmojiFiles> };
const gb = globalThis as unknown as { __tgEmojiBatch?: Map<string, EmojiBatch> };
const batches: Map<string, EmojiBatch> = (gb.__tgEmojiBatch ??= new Map());

/** Joins (or opens) the account's batch of custom emoji to fetch; its `run` settles with all of the batch's files. */
function inBatch(acct: string, id: string): EmojiBatch {
  let b = batches.get(acct);
  if (!b || b.ids.size >= EMOJI_BATCH_MAX) {
    const ids = new Set<string>();
    const mine: EmojiBatch = {
      ids,
      run: new Promise<void>((r) => setTimeout(r, EMOJI_BATCH_MS)).then(() => {
        if (batches.get(acct) === mine) batches.delete(acct);
        return downloadCustomEmoji(acct, [...ids]);
      }),
    };
    b = mine;
    batches.set(acct, b);
  }
  b.ids.add(id);
  return b;
}

/**
 * A custom emoji's file (stored once, under media/tg/emoji/<document id>), fetched with the account's Telegram
 * connection the first time. `docId` must be validated (parseDocId).
 */
export function telegramEmoji(acct: string, docId: string): Promise<MediaResult> {
  const key = EMOJI + docId;
  return shared(key, () => fetchEmoji(key, acct, docId));
}

async function fetchEmoji(key: string, acct: string, docId: string): Promise<MediaResult> {
  const info = await infoMeta(key);
  if (info) return { key, ...info };
  const no = await kvGet<"missing">(NO + key);
  if (no) return no;
  const soon = await storedSoon([key]);
  if (soon) return soon;

  const batch = inBatch(acct, docId);
  let files: EmojiFiles;
  try {
    files = await batch.run;
  } catch (e) {
    if (e instanceof TelegramBusyError) return "busy";
    // A 400 for this id alone: Telegram has nothing to give. For a batch it may be any of its ids (or the
    // request), so nobody's emoji is marked missing for it: they're asked for again.
    if ((e as { code?: unknown })?.code === 400 && batch.ids.size === 1) {
      await kvSet(NO + key, "missing", NO_TTL);
      return "missing";
    }
    console.error("[telegram account] custom emoji download failed:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
    return "unavailable";
  }
  const m = files.get(docId);
  // Missing only when Telegram's answer left it out; a failed download is tried again next time.
  if (m === "missing") {
    await kvSet(NO + key, "missing", NO_TTL);
    return "missing";
  }
  if (!m || m === "failed") return "unavailable";
  await kvSet(STORING + key, 1, STORING_TTL).catch(() => {});
  return { key, name: m.name, mime: m.mime, data: m.data, stored: store(key, m) };
}

/* ---------- the sticker picker ---------- */

/**
 * A sticker's file for the composer's picker, by document id: stored once under media/tg/stickers/<document id> (the
 * key received and sent stickers use), downloaded the first time with the account's connection and the sticker's
 * remembered document (see telegramStickers). `docId` must be validated (parseDocId).
 */
export function telegramStickerFile(acct: string, docId: string): Promise<MediaResult> {
  const key = STICKERS + docId;
  const from = `picker:${acct}`;
  const running = inflight.get(key);
  // A download started for a message (or another account) shares its file, but not its "missing"/"busy".
  if (running && stickerFrom.get(running) !== from) {
    return running.then((r) => (typeof r === "object" ? r : fetchStickerFile(key, acct, docId)));
  }
  const p = shared(key, () => fetchStickerFile(key, acct, docId));
  if (!running) stickerFrom.set(p, from);
  return p;
}

async function fetchStickerFile(key: string, acct: string, docId: string): Promise<MediaResult> {
  const info = await infoMeta(key);
  if (info) return { key, ...info };
  // "No file" is about this account's copy of the sticker (another account may still have it).
  const noKey = `${NO}${key}@${acct}`;
  const no = await kvGet<"missing" | "too-large">(noKey);
  if (no) return no;
  const soon = await storedSoon([key]);
  if (soon) return soon;

  let m: Awaited<ReturnType<typeof downloadStickerFile>>;
  try {
    m = await downloadStickerFile(acct, docId);
  } catch (e) {
    if (e instanceof TelegramBusyError) return "busy";
    if ((e as { code?: unknown })?.code === 400) {
      await kvSet(noKey, "missing", NO_TTL);
      return "missing";
    }
    console.error("[telegram account] sticker download failed:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
    return "unavailable";
  }
  // No ref for it (its save may have failed): not remembered, the next request looks again.
  if (m === "no-ref") return "unavailable";
  if (m === "too-large" || !m) {
    const r = m || "missing";
    await kvSet(noKey, r, NO_TTL);
    return r;
  }
  // Picker thumbnails are served but NOT stored: browsing 20 sets would spend hundreds of Blob writes
  // (a small monthly budget) on stickers nobody sends. The browser keeps each one for a year; a sticker
  // that is sent or received is stored then, under this same key, and later picker views reuse it.
  return { key, name: m.name, mime: m.mime, data: m.data };
}
