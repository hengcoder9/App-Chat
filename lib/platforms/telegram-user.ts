import { createRequire } from "node:module";
import path from "node:path";
import QRCode from "qrcode";
import { Api, TelegramClient, helpers, sessions, utils } from "telegram";
import type { NewMessageEvent } from "telegram/events";
import type { LogLevel } from "telegram/extensions/Logger";
import { publish } from "../events";
import { ingest } from "../ingest";
import { seal, unseal } from "../secure";
import { deleteConversation, deleteMeta, getConversation, getMeta, listConversations, putConversation, setMeta } from "../store";
import type { Attachment, Conversation, PlatformStatus, TelegramLoginState } from "../types";
import { cfg } from "../config";
import { attachmentKind, MAX_UPLOAD_BYTES, type OutgoingFile } from "../uploads";

/*
 * Your own Telegram account (MTProto, via GramJS): sign in with a QR code or phone number,
 * then every private chat, group and channel you're in shows up in the inbox.
 * Needs TELEGRAM_API_ID / TELEGRAM_API_HASH from https://my.telegram.org → API development tools.
 */

const SESSION_KEY = "telegramUser.session";
const ME_KEY = "telegramUser.me";
/** App user id of the admin who connected the account (missing for connections made before this was recorded). */
const OWNER_KEY = "telegramUser.owner";

export const telegramOwner = () => getMeta(OWNER_KEY) as string | undefined;

// Loaded with Node's require so it is the same (unbundled) GramJS copy as "telegram" above;
// GramJS relies on instanceof checks, so two copies would break it.
const nodeRequire = createRequire(path.join(process.cwd(), "package.json"));
const { NewMessage } = nodeRequire("telegram/events") as typeof import("telegram/events");
const { CustomFile } = nodeRequire("telegram/client/uploads") as typeof import("telegram/client/uploads");

const apiId = () => Number(cfg("TELEGRAM_API_ID") || 0);
const apiHash = () => cfg("TELEGRAM_API_HASH");
export const telegramUserAvailable = () => Boolean(apiId() && apiHash());

interface State {
  client?: TelegramClient;
  me?: string;
  error?: string;
  login: TelegramLoginState;
  loginClient?: TelegramClient;
  loginRun?: number;
  pending?: { kind: "code" | "password"; resolve: (v: string) => void; reject: (e: Error) => void };
}
const g = globalThis as unknown as { __tgUser?: State };
const S: State = (g.__tgUser ??= { login: { step: "idle" } });

function newClient(session = "") {
  const client = new TelegramClient(new sessions.StringSession(session), apiId(), apiHash(), {
    connectionRetries: 5,
    deviceModel: "Chating",
    systemVersion: "Web",
    appVersion: "1.0",
  });
  client.setLogLevel("error" as LogLevel);
  return client;
}

/* ---------- login ---------- */

const FRIENDLY: Record<string, string> = {
  PHONE_NUMBER_INVALID: "That phone number isn't valid. Use international format, e.g. +855 12 345 678.",
  PHONE_NUMBER_BANNED: "This phone number is banned by Telegram.",
  PHONE_CODE_INVALID: "Wrong code. Check the code Telegram sent you and try again.",
  PHONE_CODE_EMPTY: "Enter the code Telegram sent you.",
  PHONE_CODE_EXPIRED: "The code expired. Start again to get a new one.",
  PASSWORD_HASH_INVALID: "Wrong two-step verification password.",
  API_ID_INVALID: "TELEGRAM_API_ID / TELEGRAM_API_HASH are not valid.",
  AUTH_USER_CANCEL: "Sign-in cancelled.",
};
const RETRY = new Set(["PHONE_CODE_INVALID", "PHONE_CODE_EMPTY", "PASSWORD_HASH_INVALID"]);

function errCode(err: unknown) {
  const e = err as { errorMessage?: string; message?: string };
  return e.errorMessage ?? e.message ?? String(err);
}
/** errCode, plus where it happened when it isn't a Telegram error (those have a code; anything else is a bug here). */
function errWhere(err: unknown) {
  if ((err as { errorMessage?: string })?.errorMessage) return errCode(err);
  return `${errCode(err)}\n${(err as Error)?.stack?.split("\n").slice(1, 7).join("\n") ?? ""}`;
}
function friendly(err: unknown) {
  const code = errCode(err);
  if (code.startsWith("FLOOD_WAIT")) {
    const s = Number((err as { seconds?: number }).seconds ?? 0);
    return `Telegram asks to wait ${s > 90 ? Math.ceil(s / 60) + " min" : s + " s"} before trying again.`;
  }
  return FRIENDLY[code] ?? code;
}

export function loginState(): TelegramLoginState {
  return S.login;
}

/** ownerId: the app user signing in; recorded as the account's owner once sign-in succeeds. */
export async function beginLogin(method: "qr" | "phone", phone?: string, ownerId?: string) {
  if (!telegramUserAvailable()) throw new Error("Set TELEGRAM_API_ID and TELEGRAM_API_HASH in .env.local first.");
  if (method === "phone" && !/^\+?[\d\s()-]{6,20}$/.test(phone ?? "")) throw new Error(FRIENDLY.PHONE_NUMBER_INVALID);
  await cancelLogin();

  const run = (S.loginRun ?? 0) + 1;
  S.loginRun = run;
  const current = () => S.loginRun === run;
  const cleanPhone = phone?.replace(/[\s()-]/g, "");
  S.login = { step: "starting", method, phone: cleanPhone };

  const client = newClient();
  S.loginClient = client;
  await client.connect();

  const ask = (kind: "code" | "password", extra: Partial<TelegramLoginState> = {}) =>
    new Promise<string>((resolve, reject) => {
      if (!current()) return reject(new Error("AUTH_USER_CANCEL"));
      S.pending = { kind, resolve, reject };
      S.login = { ...S.login, ...extra, step: kind, qrSvg: undefined };
    });

  const common = {
    password: (hint?: string) => ask("password", { passwordHint: hint || undefined }),
    onError: async (err: Error) => {
      if (!current()) return true;
      S.login = { ...S.login, error: friendly(err) };
      return !RETRY.has(errCode(err)); // true = stop
    },
  };
  const creds = { apiId: apiId(), apiHash: apiHash() };

  const signIn =
    method === "qr"
      ? client.signInUserWithQrCode(creds, {
          ...common,
          qrCode: async ({ token, expires }) => {
            if (!current()) throw new Error("AUTH_USER_CANCEL");
            const url = `tg://login?token=${Buffer.from(token).toString("base64url")}`;
            S.login = { ...S.login, step: "qr", qrSvg: await QRCode.toString(url, { type: "svg", margin: 1 }), qrExpires: expires * 1000 };
          },
        })
      : client.signInUser(creds, { ...common, phoneNumber: cleanPhone!, phoneCode: () => ask("code") });

  signIn
    .then(async () => {
      if (!current()) return client.destroy();
      S.loginClient = undefined;
      S.pending = undefined;
      setMeta(SESSION_KEY, seal(client.session.save() as unknown as string));
      if (ownerId) setMeta(OWNER_KEY, ownerId);
      else deleteMeta(OWNER_KEY);
      await adopt(client);
      S.login = { step: "done" };
    })
    .catch(async (err) => {
      if (!current()) return;
      S.login = { step: "error", method, phone: cleanPhone, error: friendly(err) };
      S.pending = undefined;
      S.loginClient = undefined;
      await client.destroy().catch(() => {});
    });
}

export function submitLogin(kind: "code" | "password", value: string) {
  if (!S.pending || S.pending.kind !== kind) throw new Error("Telegram isn't waiting for that right now.");
  const p = S.pending;
  S.pending = undefined;
  S.login = { ...S.login, step: "starting", error: undefined };
  p.resolve(value.trim());
}

export async function cancelLogin() {
  S.loginRun = (S.loginRun ?? 0) + 1;
  S.pending?.reject(new Error("AUTH_USER_CANCEL"));
  S.pending = undefined;
  const c = S.loginClient;
  S.loginClient = undefined;
  if (S.login.step !== "done") S.login = { step: "idle" };
  await c?.destroy().catch(() => {});
}

/* ---------- connected client ---------- */

async function adopt(client: TelegramClient) {
  if (S.client && S.client !== client) await S.client.destroy().catch(() => {});
  S.client = client;
  S.error = undefined;
  const me = (await client.getMe()) as Api.User;
  S.me = [me.firstName, me.lastName].filter(Boolean).join(" ") + (me.username ? ` (@${me.username})` : me.phone ? ` (+${me.phone})` : "");
  setMeta(ME_KEY, S.me);
  client.addEventHandler((e: NewMessageEvent) => void onNewMessage(e), new NewMessage({}));
  console.log("[telegram account] connected as", S.me);
  await syncDialogs().catch((e) => console.error("[telegram account] dialog sync failed:", errWhere(e)));
  void deepSync(); // older chats: photos, names and access keys
}

/** Called once at server start: reconnect with the saved session. */
export async function startTelegramUser() {
  if (!telegramUserAvailable() || S.client) return;
  const session = unseal(getMeta(SESSION_KEY) as string | undefined);
  if (!session) return;
  const client = newClient(session);
  try {
    await client.connect();
    if (!(await client.checkAuthorization())) {
      deleteMeta(SESSION_KEY);
      S.error = "The Telegram session was ended (signed out from another device). Sign in again.";
      await client.destroy();
      return;
    }
    await adopt(client);
  } catch (e) {
    S.error = friendly(e);
    console.error("[telegram account]", S.error);
  }
}

export async function logoutTelegramUser() {
  const c = S.client;
  S.client = undefined;
  S.me = undefined;
  if (c) {
    await c.invoke(new Api.auth.LogOut()).catch(() => {});
    await c.destroy().catch(() => {});
  }
  deleteMeta(SESSION_KEY);
  deleteMeta(ME_KEY);
  deleteMeta(OWNER_KEY);
  for (const conv of listConversations()) if (conv.platform === "telegram" && conv.source === "user") deleteConversation(conv.id);
  deleteMeta("tgu.hist:", true);
  deleteMeta("tgu.peer:", true);
  S.login = { step: "idle" };
  publish({ type: "reset" });
}

export function telegramUserStatus(): AppStatusTelegramUser {
  const available = telegramUserAvailable();
  const connected = Boolean(S.client?.connected);
  return {
    available,
    configured: available && Boolean(S.client || getMeta(SESSION_KEY)),
    connected,
    account: S.me ?? (getMeta(ME_KEY) as string | undefined),
    mode: "account",
    error: connected ? undefined : S.error,
    login: S.login,
    ownerId: telegramOwner(),
  };
}
type AppStatusTelegramUser = PlatformStatus & { available: boolean; login: TelegramLoginState; ownerId?: string };

/* ---------- peers ---------- */

/*
 * Telegram needs an access hash (a per-account key) to send to a user or channel, not just its id.
 * GramJS only keeps those in memory, so they're lost on restart and missing for chats that weren't
 * in the startup sync. We save them (they're not secret on their own) as messages arrive.
 */

function rememberPeer(peerId: string, e: unknown) {
  let v: string | undefined;
  if (e instanceof Api.User && e.accessHash) v = `user:${e.id}:${e.accessHash}`;
  else if (e instanceof Api.Channel && e.accessHash) v = `channel:${e.id}:${e.accessHash}`;
  else if (e instanceof Api.Chat) v = `chat:${e.id}`;
  if (v && getMeta(`tgu.peer:${peerId}`) !== v) setMeta(`tgu.peer:${peerId}`, v);
}

function savedPeer(peerId: string): Api.TypeInputPeer | null {
  const v = getMeta(`tgu.peer:${peerId}`) as string | undefined;
  if (!v) return null;
  const [type, id, hash] = v.split(":");
  const big = helpers.returnBigInt;
  if (type === "user") return new Api.InputPeerUser({ userId: big(id), accessHash: big(hash) });
  if (type === "channel") return new Api.InputPeerChannel({ channelId: big(id), accessHash: big(hash) });
  if (type === "chat") return new Api.InputPeerChat({ chatId: big(id) });
  return null;
}

const g2 = globalThis as unknown as { __tgDeepSync?: Promise<void> };

/** Fills in a chat's real name if it was saved before Telegram told us who it was. */
function fixTitle(peerId: string, entity: unknown) {
  const conv = getConversation(`telegram:u${peerId}`);
  if (!conv || (conv.title !== "Telegram chat" && conv.subtitle)) return;
  const info = entityInfo(entity);
  if (info.title === "Telegram chat") return;
  Object.assign(conv, { title: info.title, subtitle: info.subtitle });
  putConversation(conv);
  publish({ type: "conversation", conversation: conv });
}

/* ---------- chat photos ---------- */

/** The chat's current photo (id + the data center it lives on), or null when it has none. */
function chatPhoto(entity: unknown): { id: string; dc: number } | null {
  if (entity instanceof Api.User && entity.self) return null; // "Saved Messages" keeps its own look
  const p = (entity as { photo?: unknown } | undefined)?.photo;
  if (p instanceof Api.UserProfilePhoto || p instanceof Api.ChatPhoto) return { id: p.photoId.toString(), dc: p.dcId };
  return null;
}

/**
 * Whether an entity's photo field can be believed. Unknown or forbidden chats can't, and neither can
 * "min" entities (partial copies inside updates): Telegram says not to use their photo unless apply_min_photo is set.
 */
function photoTrusted(entity: unknown): boolean {
  if (entity instanceof Api.Chat) return true;
  if (entity instanceof Api.User) return !entity.min || Boolean(entity.applyMinPhoto);
  if (entity instanceof Api.Channel) return !entity.min;
  return false;
}

/** URL of a chat's photo. The photo id is part of it, so a new photo gets a new URL (and browsers can cache forever). */
function photoUrl(peerId: string, entity: unknown): string | undefined {
  const p = photoTrusted(entity) ? chatPhoto(entity) : null;
  return p ? `/api/telegram/avatar?peer=${encodeURIComponent(peerId)}&photo=${p.id}&dc=${p.dc}` : undefined;
}

/** Keeps a stored chat's photo in step with Telegram: adds, changes or clears it. */
function fixAvatar(peerId: string, entity: unknown) {
  if (!photoTrusted(entity)) return; // keep what we have
  const conv = getConversation(`telegram:u${peerId}`);
  if (!conv) return;
  const url = photoUrl(peerId, entity);
  if (conv.avatarUrl === url) return;
  conv.avatarUrl = url;
  putConversation(conv);
  publish({ type: "conversation", conversation: conv });
}

/**
 * Downloads a chat's small (160×160) photo, or null when Telegram has no bytes for it.
 * Throws while the account isn't connected (e.g. just after a restart), so callers can retry later.
 * No deadline here: the caller (lib/tg-avatars.ts) applies one to the whole lookup + download.
 */
export async function downloadChatPhoto(peerId: string, photoId: string, dcId: number): Promise<Buffer | null> {
  const client = S.client;
  if (!client?.connected) throw new Error("Telegram account not connected yet");
  const peer = await resolvePeer(peerId);
  const data = await client.downloadFile(new Api.InputPeerPhotoFileLocation({ peer, photoId: helpers.returnBigInt(photoId), big: false }), { dcId });
  return Buffer.isBuffer(data) && data.length ? data : null;
}

/** Loads up to 500 chats to learn their access keys and names. At most once a minute. */
function deepSync(): Promise<void> {
  const client = S.client;
  if (!client) return Promise.resolve();
  g2.__tgDeepSync ??= (async () => {
    for (const d of await client.getDialogs({ limit: 500 })) {
      if (!d.id || !d.entity) continue;
      rememberPeer(d.id.toString(), d.entity);
      fixTitle(d.id.toString(), d.entity);
      fixAvatar(d.id.toString(), d.entity);
    }
  })()
    .catch((e) => console.error("[telegram account] deep sync failed:", errCode(e)))
    .finally(() => setTimeout(() => (g2.__tgDeepSync = undefined), 60_000));
  return g2.__tgDeepSync;
}

/** Turns a chat id into something Telegram accepts, trying: memory → saved key → a wider dialog sync. */
async function resolvePeer(peerId: string): Promise<Api.TypeInputPeer> {
  const client = S.client;
  if (!client) throw new Error("Your Telegram account isn't connected. Sign in again in Settings.");
  try {
    return await client.getInputEntity(peerId);
  } catch {
    /* not in GramJS's memory cache */
  }
  const saved = savedPeer(peerId);
  if (saved) return saved;

  // Last resort: load many more chats (this also fills the cache and saves their keys).
  await deepSync();
  try {
    return await client.getInputEntity(peerId);
  } catch {
    const again = savedPeer(peerId);
    if (again) return again;
    throw new Error("Telegram doesn't let this account message that person yet. Open the chat once in the Telegram app, then try again.");
  }
}

/* ---------- messages ---------- */

function entityInfo(e: unknown): { title: string; subtitle: string; group: boolean } {
  if (e instanceof Api.User) {
    if (e.self) return { title: "Saved Messages", subtitle: "Your cloud chat", group: false };
    const name = [e.firstName, e.lastName].filter(Boolean).join(" ").trim();
    return { title: name || (e.username ? `@${e.username}` : e.phone ? `+${e.phone}` : "Deleted account"), subtitle: e.bot ? "Bot" : e.username ? `@${e.username}` : "Private chat", group: false };
  }
  if (e instanceof Api.Channel) return { title: e.title, subtitle: e.broadcast ? "Channel" : "Group", group: !e.broadcast };
  if (e instanceof Api.Chat) return { title: e.title, subtitle: "Group", group: true };
  return { title: "Telegram chat", subtitle: "", group: false };
}

export const telegramMediaUrl = (peerId: string, msgId: number | string) => `/api/telegram/media?peer=${encodeURIComponent(peerId)}&id=${msgId}`;

/**
 * Seconds of a voice message, audio or video. Read from the document's attributes:
 * GramJS's own file.duration throws ("Right-hand side of 'instanceof' is not callable").
 */
function durationOf(msg: Api.Message): number | undefined {
  const doc = msg.document;
  if (!(doc instanceof Api.Document)) return undefined;
  for (const attr of doc.attributes) {
    if ((attr instanceof Api.DocumentAttributeAudio || attr instanceof Api.DocumentAttributeVideo) && attr.duration > 0) return attr.duration;
  }
  return undefined;
}

function attachmentsOf(msg: Api.Message, peerId: string): Attachment[] {
  const a: Attachment[] = [];
  const url = telegramMediaUrl(peerId, msg.id);
  const f = msg.file;
  const meta = {
    url,
    name: (f?.name as string | undefined) || undefined,
    mime: f?.mimeType || undefined,
    size: f?.size != null ? Number(f.size) || undefined : undefined,
    duration: durationOf(msg),
  };
  if (msg.photo) a.push({ kind: "image", url, label: "📷 Photo" });
  else if (msg.sticker) a.push({ kind: "sticker", label: `${(msg.file?.emoji as string | undefined) ?? ""} Sticker`.trim() });
  else if (msg.voice) a.push({ ...meta, kind: "audio", voice: true, label: "🎤 Voice message" });
  else if (msg.gif) a.push({ ...meta, kind: "video", label: "GIF" });
  else if (msg.video) a.push({ ...meta, kind: "video", label: `🎬 ${meta.name ?? "Video"}` });
  else if (msg.audio) a.push({ ...meta, kind: "audio", label: `🎵 ${meta.name ?? "Audio"}` });
  else if (msg.document) a.push({ ...meta, kind: "file", label: `📎 ${meta.name ?? "File"}` });
  else if (msg.geo && msg.geo instanceof Api.GeoPoint) a.push({ kind: "location", label: "📍 Location", url: `https://maps.google.com/?q=${msg.geo.lat},${msg.geo.long}` });
  else if (msg.contact) a.push({ kind: "other", label: `👤 ${msg.contact.firstName} ${msg.contact.phoneNumber}` });
  else if (msg.poll) a.push({ kind: "other", label: "📊 Poll" });
  return a;
}

async function ingestMessage(msg: Api.Message, opts: { countUnread: boolean; chat?: unknown }) {
  if (!(msg instanceof Api.Message)) return null; // skip service messages (joins, pins…)
  const peerId = utils.getPeerId(msg.peerId);
  const chat = opts.chat ?? (await msg.getChat().catch(() => undefined));
  rememberPeer(peerId, chat);
  // Telegram sometimes sends a message without the sender's details: look them up in the background.
  if (!chat && !getMeta(`tgu.peer:${peerId}`)) void deepSync();
  const info = entityInfo(chat);
  let senderName: string | undefined;
  if (info.group && !msg.out) {
    const sender = await msg.getSender().catch(() => undefined);
    senderName = sender ? entityInfo(sender).title : undefined;
  }
  const result = ingest({
    platform: "telegram",
    source: "user",
    chatId: peerId,
    title: info.title,
    subtitle: info.subtitle,
    avatarUrl: photoUrl(peerId, chat),
    messageId: `${peerId}:${msg.id}`,
    direction: msg.out ? "out" : "in",
    senderName,
    text: msg.message ?? "",
    attachments: attachmentsOf(msg, peerId),
    at: msg.date * 1000,
    countUnread: opts.countUnread,
  });
  fixAvatar(peerId, chat); // also clears a photo the chat no longer has
  return result;
}

async function onNewMessage(e: NewMessageEvent) {
  try {
    await ingestMessage(e.message, { countUnread: true });
  } catch (err) {
    console.error("[telegram account] message failed:", errWhere(err));
  }
}

/** Imports your most recent chats (last message + unread count) and fills GramJS's id cache. */
async function syncDialogs() {
  const client = S.client;
  if (!client) return;
  const dialogs = await client.getDialogs({ limit: 60 });
  for (const d of dialogs) {
    if (d.id && d.entity) {
      rememberPeer(d.id.toString(), d.entity);
      fixTitle(d.id.toString(), d.entity);
      fixAvatar(d.id.toString(), d.entity);
    }
    if (!d.message || !d.id) continue;
    const r = await ingestMessage(d.message, { countUnread: false, chat: d.entity });
    const id = `telegram:u${d.id.toString()}`;
    const conv = getConversation(id);
    if (conv && conv.unread !== d.unreadCount) {
      conv.unread = d.unreadCount;
      putConversation(conv);
      if (!r) publish({ type: "conversation", conversation: conv });
    }
  }
  publish({ type: "reset" });
}

/** Loads the last 50 messages of a chat the first time it's opened. */
export async function loadHistory(conv: Conversation) {
  const client = S.client;
  const key = `tgu.hist:${conv.id}`;
  if (!client || getMeta(key)) return;
  const peer = await resolvePeer(conv.externalId);
  const msgs = await client.getMessages(peer, { limit: 50 });
  const chat = await client.getEntity(peer).catch(() => undefined);
  for (const m of [...msgs].reverse()) await ingestMessage(m, { countUnread: false, chat });
  setMeta(key, 1);
}

export async function sendTelegramUser(peerId: string, text: string) {
  const client = S.client;
  if (!client) throw new Error("Your Telegram account isn't connected. Sign in again in Settings.");
  // parseMode false: send the text exactly as typed (GramJS would otherwise read it as markdown).
  const m = await client.sendMessage(await resolvePeer(peerId), { message: text, parseMode: false });
  return `${peerId}:${m.id}`;
}

export async function markReadTelegramUser(peerId: string) {
  if (!S.client) return;
  await resolvePeer(peerId)
    .then((peer) => S.client!.markAsRead(peer))
    .catch(() => {});
}

/** Sends a photo, voice message or file from your account (as you). */
export async function sendTelegramUserFile(peerId: string, f: OutgoingFile, caption: string) {
  const client = S.client;
  if (!client) throw new Error("Your Telegram account isn't connected. Sign in again in Settings.");
  const kind = attachmentKind(f);
  const seconds = Math.max(1, Math.round(f.duration ?? 0));
  // GramJS can't read a file's length or size itself. Without them Telegram shows a 0:00, 1×1 player,
  // so videos (MP4 only: what Telegram plays inline) and music go as media only when the browser could read them.
  const playableVideo = kind === "video" && f.mime === "video/mp4" && f.duration && f.width && f.height;
  const music = kind === "audio" && !f.voice && f.duration;
  const attributes = f.voice
    ? [new Api.DocumentAttributeAudio({ voice: true, duration: seconds })]
    : playableVideo
      ? [new Api.DocumentAttributeVideo({ duration: f.duration!, w: f.width!, h: f.height!, supportsStreaming: true })]
      : music
        ? [new Api.DocumentAttributeAudio({ duration: seconds, title: f.name.replace(/\.[^.]+$/, "") })]
        : undefined;
  const m = await client.sendFile(await resolvePeer(peerId), {
    file: new CustomFile(f.name, f.data.length, "", f.data),
    caption,
    parseMode: false,
    // Big images and GIFs as files: as photos they'd be flattened or refused (photo limit 10 MB).
    forceDocument:
      kind === "file" ||
      f.mime === "image/gif" ||
      (kind === "image" && f.data.length > 10 * 1024 * 1024) ||
      (kind === "video" && !playableVideo) ||
      (kind === "audio" && !f.voice && !music),
    voiceNote: f.voice,
    supportsStreaming: Boolean(playableVideo),
    attributes,
    workers: 2,
  });
  return `${peerId}:${m.id}`;
}

/** A message's photo, video, voice, audio or file (up to 50 MB), or null if it has none. */
export async function downloadMessageMedia(peerId: string, id: number): Promise<{ data: Buffer; mime: string; name: string } | null | "too-large"> {
  const client = S.client;
  if (!client) return null;
  const [msg] = await client.getMessages(await resolvePeer(peerId), { ids: [id] });
  if (!msg?.media || msg.sticker) return null;
  if (!msg.photo && !msg.document) return null;
  if (msg.file?.size != null && Number(msg.file.size) > MAX_UPLOAD_BYTES) return "too-large";
  const data = await client.downloadMedia(msg, {});
  if (!Buffer.isBuffer(data) || !data.length) return null;
  if (msg.photo) return { data, mime: "image/jpeg", name: `photo-${id}.jpg` };
  const mime = msg.file?.mimeType || "application/octet-stream";
  const ext = mime.split("/")[1]?.split(";")[0]?.replace(/[^a-z0-9]/g, "") || "bin";
  return { data, mime, name: (msg.file?.name as string | undefined) || `${msg.voice ? "voice" : "file"}-${id}.${ext}` };
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Your own Telegram profile (name, @username, bio, big photo), or null when not connected.
 * GramJS calls have no deadline of their own (they wait through reconnects and short flood waits),
 * so each step is capped. Bio and photo are best effort: a failure there leaves them out.
 */
export async function telegramProfile(): Promise<{ name: string; username?: string; bio?: string; photo?: Buffer } | null> {
  const client = S.client;
  if (!client) return null;
  const me = (await withTimeout(client.getMe(), 10_000, "Reading your Telegram account")) as Api.User;
  const full = await withTimeout(client.invoke(new Api.users.GetFullUser({ id: "me" })), 8_000, "Reading your bio").catch(() => null);
  let photo: Buffer | undefined;
  if (me.photo && !(me.photo instanceof Api.UserProfilePhotoEmpty)) {
    const data = await withTimeout(client.downloadProfilePhoto(me, { isBig: true }), 12_000, "Downloading your photo").catch(() => undefined);
    if (Buffer.isBuffer(data) && data.length) photo = data;
  }
  return {
    name: [me.firstName, me.lastName].filter(Boolean).join(" ") || me.username || "",
    username: me.username ?? undefined,
    bio: full?.fullUser.about || undefined,
    photo,
  };
}
