import { requireActiveUser } from "@/lib/billing";
import { deleteFile, readFile, usingBlob } from "@/lib/files";
import { webmOpusToOgg } from "@/lib/ogg";
import { canSee, notFound } from "@/lib/ownership";
import { loadHistory, stickerInfo, telegramMediaUrl } from "@/lib/platforms/telegram-user";
import { sendToConversation, type OutgoingSticker } from "@/lib/send";
import { parseDocId } from "@/lib/tg-media";
import { MAIN, accountOf } from "@/lib/tg-accounts";
import { getConversation, listMessages } from "@/lib/store";
import { INCOMING_PATH, MAX_UPLOAD_BYTES, cleanFileName, type OutgoingFile } from "@/lib/uploads";
import type { Message } from "@/lib/types";
import { tr, type Lang } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { inbox } from "@/lib/i18n/inbox";
import { platform, trPlatform } from "@/lib/i18n/platform";

export const dynamic = "force-dynamic";
// Sending a large file to Telegram or Facebook can take a while (waiting for the Telegram connection,
// then the upload). 300 s is the most Vercel Hobby allows; a cut-off send could stay "sending" for good.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

const bad = (error: string, status = 400) => Response.json({ error }, { status });

export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);
  const conv = await getConversation(id);
  if (!conv || !(await canSee(auth, conv))) return notFound();
  const lang = await getLang();
  // A failed message keeps its (English) error: shown in the reader's language.
  const localized = (m: Message): Message => (m.error ? { ...m, error: trPlatform(lang, m.error) } : m);
  if (conv.platform === "telegram" && conv.source === "user") {
    await loadHistory(conv).catch((e) => console.error("[telegram account] history:", (e as Error).message));
    const acct = accountOf(conv);
    return Response.json((await listMessages(id)).map(withMediaLinks).map((m) => withStickerLinks(m, acct)).map(localized));
  }
  return Response.json((await listMessages(id)).map(localized));
}

/** Messages saved before media links existed (so before there could be more than one account, "main"): point their files at the Telegram media route. */
function withMediaLinks(m: Message): Message {
  const ref = /^(-?\d+):(\d+)$/.exec(m.externalId ?? "");
  if (!ref || !m.attachments?.some((a) => !a.url && ["image", "video", "audio", "file"].includes(a.kind))) return m;
  return {
    ...m,
    attachments: m.attachments.map((a) =>
      a.url || !["image", "video", "audio", "file"].includes(a.kind)
        ? a
        : { ...a, url: telegramMediaUrl(MAIN, ref[1], ref[2]), voice: a.voice ?? (a.label?.startsWith("🎤") || undefined) },
    ),
  };
}

/**
 * Stickers saved before they had a link: point them at the Telegram media route of this chat's account (without
 * a sticker id, so each is stored per message like other media). Only in the answer; the store is left as is.
 */
function withStickerLinks(m: Message, acct: string): Message {
  const ref = /^(-?\d+):(\d+)$/.exec(m.externalId ?? "");
  if (!ref || !m.attachments?.some((a) => a.kind === "sticker" && !a.url)) return m;
  return { ...m, attachments: m.attachments.map((a) => (a.kind === "sticker" && !a.url ? { ...a, url: telegramMediaUrl(acct, ref[1], ref[2]) } : a)) };
}

/** Vercel turns away request bodies over 4.5 MB, so there bigger files go through Blob storage. */
const FORM_LIMIT_ON_BLOB = 4 * 1024 * 1024;

/** A file the browser already put in Blob storage (see /api/uploads). */
interface UploadRef {
  pathname: string;
  name: string;
  mime: string;
  size: number;
  voice?: boolean;
  duration?: number;
  width?: number;
  height?: number;
}

function validUpload(u: unknown): u is UploadRef {
  const x = u as Partial<UploadRef> | null;
  return (
    typeof x === "object" &&
    x !== null &&
    typeof x.pathname === "string" &&
    INCOMING_PATH.test(x.pathname) &&
    typeof x.name === "string" &&
    typeof x.mime === "string" &&
    typeof x.size === "number"
  );
}

/** The browser's placeholder id for this message: a retry with the same id doesn't send twice. */
function clientIdOf(v: unknown): string | undefined {
  return typeof v === "string" && /^[A-Za-z0-9_.:-]{1,100}$/.test(v) ? v : undefined;
}

/**
 * Send a reply. Three forms:
 * - JSON { text } for text only;
 * - JSON { text, upload: { pathname, name, mime, size, voice?, duration?, width?, height? } } for a file
 *   the browser uploaded to Blob storage first (on Vercel);
 * - multipart form data with text (caption, optional), file, and for recorded voice messages
 *   voice=1 and duration (seconds); also width/height for videos (on one machine);
 * - JSON { sticker: { id } } for a sticker from the composer's picker (your Telegram accounts' chats only; the id is
 *   a document id the account's picker listed).
 * Each may carry clientId (the browser's placeholder id; a field in the form): a retry with the same
 * clientId answers with the message sent the first time instead of sending it again.
 * Answers { message, conversation }, or { error }.
 */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);
  const lang = await getLang();
  const TOO_BIG = tr(lang, inbox.srv_tooBig);
  // Someone else's chat answers as if it didn't exist. (A Blob upload for it expires by itself.)
  const conv = await getConversation(id);
  if (!conv || !(await canSee(auth, conv))) return Response.json({ error: tr(lang, inbox.srv_conversationNotFound) }, { status: 404 });

  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (usingBlob() && declared > FORM_LIMIT_ON_BLOB) return bad(tr(lang, inbox.srv_tooLargeThisWay), 413);
    if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return bad(TOO_BIG, 413);
    const form = await req.formData().catch(() => null);
    if (!form) return bad(tr(lang, inbox.srv_uploadIncomplete));
    const text = String(form.get("text") ?? "").trim();
    const f = form.get("file");
    let file: OutgoingFile | undefined;
    if (f instanceof File) {
      if (!f.size) return bad(tr(lang, inbox.srv_fileEmpty));
      if (f.size > MAX_UPLOAD_BYTES) return bad(TOO_BIG, 413);
      const prepared = prepareFile(
        lang,
        { data: Buffer.from(await f.arrayBuffer()), name: f.name, mime: f.type },
        form.get("voice") === "1",
        Number(form.get("duration")),
        Number(form.get("width")),
        Number(form.get("height")),
      );
      if (typeof prepared === "string") return bad(prepared);
      file = prepared;
    }
    return send(lang, id, auth.id, text, file, clientIdOf(form.get("clientId")));
  }

  const b = (await req.json().catch(() => ({}))) as { text?: unknown; upload?: unknown; clientId?: unknown; sticker?: unknown };
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const clientId = clientIdOf(b.clientId);
  if (b.sticker !== undefined && b.sticker !== null) {
    if (conv.platform !== "telegram" || conv.source !== "user" || conv.demo) return bad(tr(lang, inbox.srv_stickersTelegramOnly));
    const raw = (b.sticker as { id?: unknown } | null)?.id;
    const docId = parseDocId(typeof raw === "string" ? raw : null);
    if (!docId || text || b.upload) return bad(tr(lang, inbox.srv_stickerBad));
    const info = await stickerInfo(accountOf(conv), docId);
    if (!info) return bad(tr(lang, platform.tgStickerGone));
    return send(lang, id, auth.id, "", undefined, clientId, { id: docId, ...info });
  }
  if (b.upload === undefined || b.upload === null) return send(lang, id, auth.id, text, undefined, clientId);

  if (!usingBlob()) return bad(tr(lang, inbox.srv_useMessageForm));
  if (!validUpload(b.upload)) return bad(tr(lang, inbox.srv_uploadBadDescription));
  const u = b.upload;
  // The incoming copy is only needed for this send (a copy is kept under uploads/), so it goes either way.
  try {
    if (u.size > MAX_UPLOAD_BYTES) return bad(TOO_BIG, 413);
    const data = await readFile(u.pathname);
    if (!data) return bad(tr(lang, inbox.srv_uploadNotFound));
    if (!data.length) return bad(tr(lang, inbox.srv_fileEmpty));
    if (data.length > MAX_UPLOAD_BYTES) return bad(TOO_BIG, 413);
    const prepared = prepareFile(lang, { data, name: u.name, mime: u.mime }, u.voice === true, Number(u.duration), Number(u.width), Number(u.height));
    if (typeof prepared === "string") return bad(prepared);
    return await send(lang, id, auth.id, text, prepared, clientId);
  } finally {
    await deleteFile(u.pathname);
  }
}

/** `by`: the app user sending (recorded on a sent file, see /api/files/[id]). */
async function send(lang: Lang, id: string, by: string, text: string, file?: OutgoingFile, clientId?: string, sticker?: OutgoingSticker): Promise<Response> {
  if (!text && !file && !sticker) return bad(tr(lang, inbox.srv_messageEmpty));
  if (text.length > 4000) return bad(tr(lang, inbox.srv_messageTooLong));
  if (file && text.length > 1024) return bad(tr(lang, inbox.srv_captionTooLong));
  try {
    return Response.json(await sendToConversation(id, text, file, { clientId, by, sticker }));
  } catch (e) {
    const msg = (e as Error).message;
    // The two errors of lib/send.ts the status depends on are translated here; known platform errors by trPlatform.
    if (msg === "Conversation not found") return bad(tr(lang, inbox.srv_conversationNotFound), 404);
    if (msg === "This message is already being sent.") return bad(tr(lang, inbox.srv_alreadySending), 409);
    return bad(trPlatform(lang, msg), 500);
  }
}

/** A positive number up to max, or undefined. */
const upTo = (n: number, max: number) => (Number.isFinite(n) && n > 0 && n <= max ? n : undefined);

function prepareFile(lang: Lang, f: { data: Buffer; name: string; mime: string }, voice: boolean, duration: number, width: number, height: number): OutgoingFile | string {
  const data = f.data;
  const mime = (f.mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const seconds = Number.isFinite(duration) && duration > 0 ? Math.min(duration, voice ? 3600 : 24 * 3600) : undefined;
  if (!voice) {
    const media = mime.startsWith("video/") || mime.startsWith("audio/");
    const w = mime.startsWith("video/") ? upTo(Math.round(width), 16384) : undefined;
    const h = mime.startsWith("video/") ? upTo(Math.round(height), 16384) : undefined;
    return { data, name: cleanFileName(f.name), mime, voice: false, duration: media ? seconds : undefined, width: w && h ? w : undefined, height: w && h ? h : undefined };
  }

  // Voice messages: Telegram wants Ogg/Opus. Chrome/Edge record WebM/Opus, which is repackaged here.
  if (mime === "audio/webm" || mime === "video/webm") {
    const ogg = webmOpusToOgg(data);
    if (!ogg) return tr(lang, inbox.srv_recordingUnreadable);
    return { data: ogg.ogg, name: "voice.ogg", mime: "audio/ogg", voice: true, duration: seconds ?? ogg.duration };
  }
  if (mime === "audio/ogg") return { data, name: "voice.ogg", mime, voice: true, duration: seconds };
  if (mime === "audio/mp4" || mime === "audio/x-m4a" || mime === "audio/aac") return { data, name: "voice.m4a", mime: "audio/mp4", voice: true, duration: seconds };
  return tr(lang, inbox.srv_recordingFormat);
}
