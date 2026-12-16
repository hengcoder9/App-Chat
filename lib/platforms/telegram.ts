import { ingest } from "../ingest";
import { getMeta, setMeta } from "../store";
import type { Attachment, PlatformStatus } from "../types";
import { attachmentKind, type OutgoingFile } from "../uploads";
import { cfg } from "../config";

/* Telegram Bot API adapter: https://core.telegram.org/bots/api */

const token = () => cfg("TELEGRAM_BOT_TOKEN");
const mode = () => (cfg("TELEGRAM_MODE") === "webhook" ? "webhook" : "polling");

export const telegramConfigured = () => Boolean(token());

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

export function handleTelegramUpdate(update: TgUpdate) {
  const m = update.message ?? update.channel_post;
  if (!m) return;
  const chat = m.chat;
  const isPrivate = chat.type === "private";
  ingest({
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

/* ---------- connection: long polling (local dev) or webhook (production) ---------- */

const g = globalThis as unknown as { __tgGen?: number; __tgStatus?: PlatformStatus };

/** (Re)starts the bot connection. Safe to call again after the token or mode changes. */
export async function startTelegram() {
  const gen = (g.__tgGen ?? 0) + 1;
  g.__tgGen = gen; // any older poll loop stops after its current request
  g.__tgStatus = undefined;
  if (!telegramConfigured()) return;
  try {
    const me = await api<TgUser & { username: string }>("getMe");
    g.__tgStatus = { configured: true, connected: true, account: `@${me.username}`, mode: mode() };
  } catch (e) {
    g.__tgStatus = { configured: true, connected: false, mode: mode(), error: String((e as Error).message) };
    console.error("[telegram]", (e as Error).message);
    return;
  }

  if (mode() === "webhook") {
    const base = cfg("PUBLIC_URL").replace(/\/$/, "");
    if (!base) {
      g.__tgStatus.error = "TELEGRAM_MODE=webhook needs PUBLIC_URL";
      return;
    }
    await api("setWebhook", {
      url: `${base}/api/webhooks/telegram`,
      secret_token: cfg("TELEGRAM_WEBHOOK_SECRET") || undefined,
      allowed_updates: ["message", "channel_post"],
    });
    console.log("[telegram] webhook set to", `${base}/api/webhooks/telegram`);
    return;
  }

  await api("deleteWebhook", { drop_pending_updates: false });
  console.log("[telegram] long polling started as", g.__tgStatus.account);
  void pollLoop(gen);
}

async function pollLoop(gen: number) {
  let offset = Number(getMeta("telegram.offset") ?? 0);
  while (g.__tgGen === gen) {
    try {
      const updates = await api<TgUpdate[]>("getUpdates", { offset, timeout: 25, allowed_updates: ["message", "channel_post"] });
      if (g.__tgGen !== gen) break;
      for (const u of updates) {
        try {
          handleTelegramUpdate(u);
        } catch (e) {
          console.error("[telegram] update failed", e);
        }
        offset = u.update_id + 1;
        setMeta("telegram.offset", offset);
      }
      if (g.__tgStatus) g.__tgStatus.connected = true;
    } catch (e) {
      if (g.__tgStatus) {
        g.__tgStatus.connected = false;
        g.__tgStatus.error = (e as Error).message;
      }
      console.error("[telegram] poll error:", (e as Error).message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

export function telegramStatus(): PlatformStatus {
  if (!telegramConfigured()) return { configured: false, connected: false };
  return g.__tgStatus ?? { configured: true, connected: false, mode: mode(), error: "Starting…" };
}
