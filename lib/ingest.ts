import { randomUUID } from "node:crypto";
import { publish } from "./events";
import { addMessage, getConversation, listMessages, updateConversation, updateMessage, type ConversationChange } from "./store";
import type { Attachment, Conversation, CustomEmojiRange, Message, Platform } from "./types";
import { media } from "./i18n/media";

export function conversationId(platform: Platform, externalId: string | number) {
  return `${platform}:${externalId}`;
}

export function previewText(text: string, attachments?: Attachment[]) {
  if (text) return text;
  const a = attachments?.[0];
  if (!a) return "";
  // Stored in English; the browser shows it in the reader's language (mediaLabel, lib/i18n/media.ts).
  return a.label ?? { image: media.photo.en, video: media.video.en, audio: media.voice.en, file: media.file.en, sticker: media.sticker.en, location: media.location.en, other: media.attachment.en }[a.kind];
}

/**
 * Whether an echo's attachments can be the ones we're sending: both have none, or the same kind.
 * (A photo sent from the phone while a voice note uploads here must not be taken as its echo.)
 * GIFs are sent as files and may come back as video, so a GIF matches any media kind.
 */
function sameMedia(mine?: Attachment[], echo?: Attachment[]) {
  const a = mine?.[0];
  const b = echo?.[0];
  if (!a || !b) return !a && !b;
  // Two stickers sent close together: each echo goes to the bubble of the same sticker, not just the first one.
  if (a.kind === "sticker" && b.kind === "sticker") {
    const x = stickerDocId(a.url);
    const y = stickerDocId(b.url);
    if (x && y) return x === y;
  }
  return a.kind === b.kind || a.mime === "image/gif";
}

/**
 * The Telegram document id in a sticker's link: "&sticker=<id>" on a message's file, "id=<id>" on the picker's
 * copy (/api/telegram/stickers/file). Undefined for other links (e.g. Messenger's stickers).
 */
function stickerDocId(url?: string): string | undefined {
  if (!url) return undefined;
  const s = /[?&]sticker=(-?\d+)/.exec(url);
  if (s) return s[1];
  return url.startsWith("/api/telegram/stickers/file?") ? /[?&]id=(-?\d+)/.exec(url)?.[1] : undefined;
}

export interface IncomingInput {
  platform: Platform;
  chatId: string | number;
  title?: string;
  subtitle?: string;
  avatarUrl?: string;
  messageId?: string | number;
  direction: "in" | "out";
  senderName?: string;
  text: string;
  attachments?: Attachment[];
  /** Telegram custom emoji in `text` (offsets into it). */
  emoji?: CustomEmojiRange[];
  at?: number;
  demo?: boolean;
  source?: "bot" | "user";
  accountId?: string;
  /** Set false when importing history, so old messages don't count as unread. */
  countUnread?: boolean;
  /** Your own Telegram accounts: the chat's kind and contact flag, for chat folders. */
  tg?: Pick<Conversation, "tgKind" | "tgContact">;
}

/** Stores a message coming from a platform (or sent by us) and records the change for open inboxes. */
export async function ingest(input: IncomingInput): Promise<{ message: Message; conversation: Conversation } | null> {
  // Your own Telegram accounts: "main" keeps telegram:u<chat>, any other is telegram:u<account>_<chat> (lib/tg-accounts.ts).
  const id =
    input.source === "user"
      ? conversationId(input.platform, input.accountId ? `u${input.accountId}_${input.chatId}` : `u${input.chatId}`)
      : conversationId(input.platform, input.chatId);
  const at = input.at ?? Date.now();

  const message: Message = {
    id: randomUUID(),
    conversationId: id,
    platform: input.platform,
    externalId: input.messageId != null ? String(input.messageId) : undefined,
    direction: input.direction,
    senderName: input.senderName,
    text: input.text,
    attachments: input.attachments?.length ? input.attachments : undefined,
    ...(input.emoji?.length ? { emoji: input.emoji } : {}),
    at,
    status: input.direction === "out" ? "sent" : undefined,
  };

  // The platform echoes messages we sent from here, sometimes before our send call returns.
  // Match the echo to the copy we already show instead of adding it twice.
  if (input.direction === "out" && message.externalId) {
    const recent = await listMessages(id, 50);
    // Already stored (e.g. our send call returned first and saved this id): nothing to do.
    // Matching it to another "sending" copy would give two messages the same platform id.
    if (recent.some((m) => m.externalId === message.externalId)) return null;
    const mine = recent.find(
      (m) =>
        m.direction === "out" &&
        m.status === "sending" &&
        !m.externalId &&
        m.text === input.text &&
        sameMedia(m.attachments, input.attachments) &&
        Math.abs(m.at - at) < 120_000,
    );
    if (mine) {
      const updated = await updateMessage(id, mine.id, { externalId: message.externalId, status: "sent" });
      // No id on the result: another instance stored this platform id a moment ago.
      if (updated?.externalId !== message.externalId) return null;
      const conv = await getConversation(id);
      if (conv) await publish({ type: "message", message: updated, conversation: conv });
      return null;
    }
  }

  const change: ConversationChange = {
    set: {
      title: input.title || undefined,
      subtitle: input.subtitle,
      avatarUrl: input.avatarUrl,
      demo: input.demo,
      source: input.source,
      accountId: input.accountId,
      ...input.tg,
      // A reply (from here or from the native app) means the chat has been read.
      unread: input.countUnread !== false && input.direction === "out" ? 0 : undefined,
    },
    inc: { unread: input.countUnread !== false && input.direction === "in" ? 1 : 0 },
    last: { at, text: previewText(input.text, input.attachments) ?? "" },
    create: { id, platform: input.platform, externalId: String(input.chatId), title: "Unknown", lastText: "", lastAt: 0, unread: 0 },
  };

  if (!(await addMessage(message))) {
    // Duplicate delivery. If an earlier try stored the message but failed before updating the
    // conversation (the platform retried because we answered 5xx), finish that part now
    // (without counting it as unread again: we can't tell whether it was).
    const existing = await getConversation(id);
    if (!existing || existing.lastAt < at) {
      const conversation = await updateConversation(id, { ...change, inc: undefined });
      if (conversation) await publish({ type: "conversation", conversation });
    }
    return null;
  }

  // One atomic update: concurrent deliveries (an album, a burst of webhooks) each add their unread
  // and the newest message wins lastText, whatever order they finish in.
  const conversation = (await updateConversation(id, change))!;
  await publish({ type: "message", message, conversation });
  return { message, conversation };
}
