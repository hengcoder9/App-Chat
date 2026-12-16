import { randomUUID } from "node:crypto";
import { publish } from "./events";
import { addMessage, getConversation, listMessages, putConversation, updateMessage } from "./store";
import type { Attachment, Conversation, Message, Platform } from "./types";

export function conversationId(platform: Platform, externalId: string | number) {
  return `${platform}:${externalId}`;
}

export function previewText(text: string, attachments?: Attachment[]) {
  if (text) return text;
  const a = attachments?.[0];
  if (!a) return "";
  return a.label ?? { image: "📷 Photo", video: "🎬 Video", audio: "🎤 Voice message", file: "📎 File", sticker: "Sticker", location: "📍 Location", other: "Attachment" }[a.kind];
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
  return a.kind === b.kind || a.mime === "image/gif";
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
  at?: number;
  demo?: boolean;
  source?: "bot" | "user";
  accountId?: string;
  /** Set false when importing history, so old messages don't count as unread. */
  countUnread?: boolean;
}

/** Stores a message coming from a platform (or sent by us) and notifies open browsers. */
export function ingest(input: IncomingInput): { message: Message; conversation: Conversation } | null {
  const id = input.source === "user" ? conversationId(input.platform, `u${input.chatId}`) : conversationId(input.platform, input.chatId);
  const at = input.at ?? Date.now();
  const existing = getConversation(id);

  const message: Message = {
    id: randomUUID(),
    conversationId: id,
    platform: input.platform,
    externalId: input.messageId != null ? String(input.messageId) : undefined,
    direction: input.direction,
    senderName: input.senderName,
    text: input.text,
    attachments: input.attachments?.length ? input.attachments : undefined,
    at,
    status: input.direction === "out" ? "sent" : undefined,
  };

  // The platform echoes messages we sent from here, sometimes before our send call returns.
  // Match the echo to the copy we already show instead of adding it twice.
  if (input.direction === "out" && message.externalId) {
    const mine = listMessages(id, 50).find(
      (m) =>
        m.direction === "out" &&
        m.status === "sending" &&
        !m.externalId &&
        m.text === input.text &&
        sameMedia(m.attachments, input.attachments) &&
        Math.abs(m.at - at) < 120_000,
    );
    if (mine) {
      const updated = updateMessage(id, mine.id, { externalId: message.externalId, status: "sent" });
      const conv = getConversation(id);
      if (updated && conv) publish({ type: "message", message: updated, conversation: conv });
      return null;
    }
  }

  if (!addMessage(message)) return null; // duplicate delivery

  const conversation: Conversation = {
    id,
    platform: input.platform,
    externalId: String(input.chatId),
    title: input.title || existing?.title || "Unknown",
    subtitle: input.subtitle ?? existing?.subtitle,
    avatarUrl: input.avatarUrl ?? existing?.avatarUrl,
    lastText: existing && existing.lastAt > at ? existing.lastText : previewText(input.text, input.attachments) ?? "",
    lastAt: Math.max(at, existing?.lastAt ?? 0),
    // A reply (from here or from the native app) means the chat has been read.
    unread: input.countUnread === false ? existing?.unread ?? 0 : input.direction === "in" ? (existing?.unread ?? 0) + 1 : 0,
    demo: input.demo ?? existing?.demo,
    source: input.source ?? existing?.source,
    accountId: input.accountId ?? existing?.accountId,
  };
  putConversation(conversation);
  publish({ type: "message", message, conversation });
  return { message, conversation };
}
