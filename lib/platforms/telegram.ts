import crypto from "node:crypto";
import { ingest } from "../ingest";
import { getMeta, kvDel, kvGet, kvSet, setMeta } from "../store";
import type { Attachment, PlatformStatus } from "../types";
import { attachmentKind, type OutgoingFile } from "../uploads";
import { cfg, loadSettings } from "../config";

/* Telegram Bot API adapter: https://core.telegram.org/bots/api */

const token = () => cfg("TELEGRAM_BOT_TOKEN");
/** On Vercel only webhooks work: nothing keeps running there to long-poll. */
const onVercel = () => Boolean(process.env.VERCEL);
const mode = () => (onVercel() || cfg("TELEGRAM_MODE") === "webhook" ? "webhook" : "polling");
const webhookUrl = () => {
  const base = cfg("PUBLIC_URL").replace(/\/$/, "");
  return base ? `${base}/api/webhooks/telegram` : "";
};

export const telegramConfigured = () => Boolean(token());

/**
 * The secret Telegram sends back with every webhook call (X-Telegram-Bot-Api-Secret-Token).
 * TELEGRAM_WEBHOOK_SECRET if set, else one derived from AUTH_SECRET and the bot token, so the public
 * webhook URL never accepts calls without one. "" when there's no bot token (then nothing is accepted).
 */
export function webhookSecret(): string {
  const set = cfg("TELEGRAM_WEBHOOK_SECRET");
  if (set) return set;
  const auth = process.env.AUTH_SECRET;
  if (!token() || !auth) return "";
  return crypto.createHmac("sha256", auth).update(`tg-webhook:${token()}`).digest("base64url");
}

/** Whether a webhook call carries our secret (constant-time compare). Call loadSettings() first. */
export function webhookCallAllowed(header: string | null): boolean {
  const expected = webhookSecret();
  if (!expected || !header) return false;
  const a = crypto.createHash("sha256").update(header).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

async function api<T = unknown>(method: string, body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal,
  });
  const json = (await res.json()) as { ok: boolean; result: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description ?? res.status}`);
  return json.result;
}

/* ---------- incoming ---------- */

interface TgUser { id: number; first_name: string; last_name?: string; username?: string }
interface TgChat { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string }
interface TgMessage {
  message_id: number;
  date: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
  caption?: string;
  photo?: unknown[];
  video?: unknown;
  voice?: unknown;
  audio?: unknown;
  document?: { file_name?: string };
  sticker?: { emoji?: string };
  location?: { latitude: number; longitude: number };
  contact?: { first_name: string; phone_number: string };
}
export interface TgUpdate { update_id: number; message?: TgMessage; edited_message?: TgMessage; channel_post?: TgMessage }

const fullName = (u: { first_name?: string; last_name?: string }) => [u.first_name, u.last_name].filter(Boolean).join(" ");

function attachmentsOf(m: TgMessage): Attachment[] {
  const a: Attachment[] = [];
  if (m.photo) a.push({ kind: "image", label: "📷 Photo" });
  if (m.video) a.push({ kind: "video", label: "🎬 Video" });
  if (m.voice) a.push({ kind: "audio", label: "🎤 Voice message" });
  if (m.audio) a.push({ kind: "audio", label: "🎵 Audio" });
  if (m.document) a.push({ kind: "file", label: `📎 ${m.document.file_name ?? "File"}` });
  if (m.sticker) a.push({ kind: "sticker", label: `${m.sticker.emoji ?? ""} Sticker`.trim() });
  if (m.location) a.push({ kind: "location", label: "📍 Location", url: `https://maps.google.com/?q=${m.location.latitude},${m.location.longitude}` });
  if (m.contact) a.push({ kind: "other", label: `👤 ${m.contact.first_name} ${m.contact.phone_number}` });
  return a;
}

export async function handleTelegramUpdate(update: TgUpdate) {
  const m = update?.message ?? update?.channel_post;
  // Not a message we understand (or a malformed body): nothing to store.
  if (!m || typeof m.chat?.id !== "number" || typeof m.message_id !== "number" || typeof m.date !== "number") return;
  const chat = m.chat;
  const isPrivate = chat.type === "private";
  await ingest({
    platform: "telegram",
    chatId: chat.id,
    title: chat.title || fullName(chat) || chat.username || String(chat.id),
    subtitle: isPrivate ? (chat.username ? `@${chat.username}` : "Private chat") : chat.type === "channel" ? "Channel" : "Group",
    messageId: m.message_id,
    direction: "in",
    senderName: !isPrivate && m.from ? fullName(m.from) : undefined,
    text: m.text ?? m.caption ?? "",
    attachments: attachmentsOf(m),
    at: m.date * 1000,
  });
}

/* ---------- outgoing ---------- */

/** Sends a photo, voice message or file through the bot (Bot API limit: 50 MB). */
export async function sendTelegramFile(chatId: string, f: OutgoingFile, caption: string) {
  if (!telegramConfigured()) throw new Error("Telegram is not connected. Add TELEGRAM_BOT_TOKEN to .env.local");
  if (f.data.length > 50 * 1024 * 1024) throw new Error("Telegram bots can send files up to 50 MB.");
  const kind = attachmentKind(f);
  // Photos over 10 MB or GIFs go as documents (sendPhoto would reject or flatten them).
  const [method, field] =
    f.voice ? ["sendVoice", "voice"] : kind === "image" && f.mime !== "image/gif" && f.data.length <= 10 * 1024 * 1024 ? ["sendPhoto", "photo"] : ["sendDocument", "document"];
  const form = new FormData();
  form.set("chat_id", chatId);
  if (caption) form.set("caption", caption.slice(0, 1024));
  if (f.voice && f.duration) form.set("duration", String(Math.round(f.duration)));
  form.set(field, new Blob([new Uint8Array(f.data)], { type: f.mime }), f.name);
  const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, { method: "POST", body: form });
  const json = (await res.json()) as { ok: boolean; result: { message_id: number }; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description ?? res.status}`);
  return String(json.result.message_id);
}

export async function sendTelegram(chatId: string, text: string) {
  if (!telegramConfigured()) throw new Error("Telegram is not connected. Add TELEGRAM_BOT_TOKEN to .env.local");
  const r = await api<{ message_id: number }>("sendMessage", { chat_id: chatId, text });
  return String(r.message_id);
}

/* ---------- connection: webhook (Vercel, production) or long polling (one machine) ---------- */

const STATUS_KEY = "tgbot.status";
const POLL_ERROR_KEY = "tgbot.pollError";
/** What the webhook was last set with (address + secret, hashed): when it changes, set it again. */
const WEBHOOK_PRINT_KEY = "tgbot.webhookPrint";
const webhookPrint = () => crypto.createHash("sha256").update(`${token()}|${webhookUrl()}|${webhookSecret()}`).digest("hex").slice(0, 16);

/** Changes when the token, mode or address change, so a cached status for old settings isn't used. */
const settingsPrint = () => crypto.createHash("sha256").update(`${token()}|${mode()}|${webhookUrl()}`).digest("hex").slice(0, 16);

async function setWebhook() {
  const url = webhookUrl();
  if (!url) throw new Error("Receiving by webhook needs the Public URL setting.");
  await api("setWebhook", {
    url,
    secret_token: webhookSecret(),
    allowed_updates: ["message", "channel_post"],
  });
  await setMeta(WEBHOOK_PRINT_KEY, webhookPrint()).catch(() => {});
  console.log("[telegram] webhook set to", url);
}

/**
 * Applies the bot settings after they change on /admin: points Telegram's webhook at this app,
 * or (on one machine, polling mode) removes it and restarts long polling. Throws if Telegram refuses.
 */
export async function setupTelegramBot() {
  await kvDel(STATUS_KEY);
  await kvDel(POLL_ERROR_KEY);
  stopPolling();
  if (!telegramConfigured()) return;
  if (mode() === "webhook") return setWebhook();
  await api("deleteWebhook", { drop_pending_updates: false });
  startPolling();
}

/**
 * Called once when the server starts on one machine (never on Vercel): starts long polling
 * in polling mode. In webhook mode Telegram already knows where to send updates.
 */
export async function startTelegram() {
  if (onVercel()) return;
  try {
    await loadSettings();
    if (!telegramConfigured() || mode() !== "polling") return;
    // Another copy of the app (e.g. on Vercel) receives this bot's messages by webhook: taking them
    // over here on every restart would split the chats between the two. Saving the bot settings on
    // /admin still switches on purpose.
    const info = await api<{ url: string }>("getWebhookInfo");
    if (info.url && info.url !== webhookUrl()) {
      const msg = `This bot's messages go to ${info.url}. Use a separate bot token on this computer, or save the bot settings on /admin to receive them here.`;
      await kvSet(POLL_ERROR_KEY, msg, 365 * 24 * 3600_000).catch(() => {});
      console.warn("[telegram]", msg);
      return;
    }
    await api("deleteWebhook", { drop_pending_updates: false });
    startPolling();
  } catch (e) {
    console.error("[telegram]", (e as Error).message);
  }
}

/* Long polling runs only in a long-lived process on one machine, so its state is per process. */
const g = globalThis as unknown as { __tgGen?: number };

function stopPolling() {
  g.__tgGen = (g.__tgGen ?? 0) + 1; // a running loop stops after its current request
}

function startPolling() {
  if (onVercel()) return;
  stopPolling();
  const gen = g.__tgGen!;
  console.log("[telegram] long polling started");
  void pollLoop(gen);
}

async function pollLoop(gen: number) {
  let offset = Number((await getMeta("telegram.offset").catch(() => 0)) ?? 0);
  let failing = false;
  while (g.__tgGen === gen) {
    try {
      await loadSettings();
      if (!telegramConfigured() || mode() !== "polling") break;
      const updates = await api<TgUpdate[]>("getUpdates", { offset, timeout: 25, allowed_updates: ["message", "channel_post"] });
      if (g.__tgGen !== gen) break;
      for (const u of updates) {
        try {
          await handleTelegramUpdate(u);
        } catch (e) {
          console.error("[telegram] update failed", e);
        }
        offset = u.update_id + 1;
        await setMeta("telegram.offset", offset);
      }
      if (failing) {
        failing = false;
        await kvDel(POLL_ERROR_KEY).catch(() => {});
      }
    } catch (e) {
      failing = true;
      await kvSet(POLL_ERROR_KEY, (e as Error).message, 120_000).catch(() => {});
      console.error("[telegram] poll error:", (e as Error).message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/**
 * The bot's state, checked with Telegram at most once a minute (shared by every instance).
 * In webhook mode it also checks where Telegram sends updates, and sets the webhook if none is set
 * (e.g. when the settings come from the environment and were never saved on /admin).
 */
export async function telegramStatus(): Promise<PlatformStatus> {
  if (!telegramConfigured()) return { configured: false, connected: false };
  const print = settingsPrint();
  const cached = await kvGet<{ print: string; s: PlatformStatus }>(STATUS_KEY).catch(() => undefined);
  if (cached?.print === print) return cached.s;

  let s: PlatformStatus;
  try {
    const me = await api<TgUser & { username: string }>("getMe");
    s = { configured: true, connected: true, account: `@${me.username}`, mode: mode() };
    if (mode() === "webhook") {
      const url = webhookUrl();
      let info = await api<{ url: string; last_error_message?: string; last_error_date?: number }>("getWebhookInfo");
      // Not set yet (settings from the environment only), or set before with another secret
      // (e.g. none, by an older version): calls would be refused, so set it again.
      const stale = info.url === url && (await getMeta(WEBHOOK_PRINT_KEY).catch(() => undefined)) !== webhookPrint();
      if (url && (!info.url || stale)) {
        await setWebhook();
        info = { url };
      }
      if (!url) s = { ...s, connected: false, error: "Receiving by webhook needs the Public URL setting." };
      else if (info.url !== url) s = { ...s, connected: false, error: `Telegram sends this bot's messages to ${info.url}. Save the bot settings on /admin to use this app.` };
      else if (info.last_error_message && info.last_error_date && Date.now() / 1000 - info.last_error_date < 600) s = { ...s, error: info.last_error_message };
    } else {
      const err = await kvGet<string>(POLL_ERROR_KEY).catch(() => undefined);
      if (err) s = { ...s, connected: false, error: err };
    }
  } catch (e) {
    s = { configured: true, connected: false, mode: mode(), error: (e as Error).message };
  }
  await kvSet(STATUS_KEY, { print, s }, 60_000).catch(() => {});
  return s;
}
