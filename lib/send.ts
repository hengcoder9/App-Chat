import { randomUUID } from "node:crypto";
import { publish } from "./events";
import { scheduleDemoReply } from "./demo";
import { addMessage, getConversation, putConversation, updateMessage } from "./store";
import { previewText } from "./ingest";
import { markSeenMessenger, sendMessenger, sendMessengerFile } from "./platforms/messenger";
import { markReadTelegramUser, sendTelegramUser, sendTelegramUserFile } from "./platforms/telegram-user";
import { sendTelegram, sendTelegramFile } from "./platforms/telegram";
import { saveUpload, type OutgoingFile } from "./uploads";
import type { Message } from "./types";

/** Sends a reply (text, and optionally one file / voice message) through the conversation's platform. */
export async function sendToConversation(conversationId: string, text: string, file?: OutgoingFile): Promise<Message> {
  const conv = getConversation(conversationId);
  if (!conv) throw new Error("Conversation not found");

  // Messenger has no captions: the file and the text are two messages there, so they are two here too
  // (each gets its own id and echo, and a failed text doesn't mark the delivered file as failed).
  if (file && text && conv.platform === "messenger" && !conv.demo) {
    await sendToConversation(conversationId, "", file);
    return sendToConversation(conversationId, text);
  }

  // Keep a copy, so the chat can show what was sent (and play / open it).
  const attachments = file ? [await saveUpload(file)] : undefined;
  const message: Message = {
    id: randomUUID(),
    conversationId,
    platform: conv.platform,
    direction: "out",
    text,
    attachments,
    at: Date.now(),
    status: "sending",
  };
  addMessage(message);
  Object.assign(conv, { lastText: previewText(text, attachments), lastAt: message.at, unread: 0 });
  putConversation(conv);
  publish({ type: "message", message, conversation: conv });

  try {
    let externalId: string;
    if (conv.demo) {
      externalId = `demo-${message.id}`;
      scheduleDemoReply(conv.id, text || "📎");
    } else if (file && conv.platform === "telegram") {
      externalId = conv.source === "user" ? await sendTelegramUserFile(conv.externalId, file, text) : await sendTelegramFile(conv.externalId, file, text);
    } else if (file) {
      externalId = await sendMessengerFile(conv.externalId, file, conv.accountId);
    } else if (conv.platform === "telegram") {
      externalId = conv.source === "user" ? await sendTelegramUser(conv.externalId, text) : await sendTelegram(conv.externalId, text);
    } else {
      externalId = await sendMessenger(conv.externalId, text, conv.accountId);
    }
    Object.assign(message, updateMessage(conversationId, message.id, { status: "sent", externalId }));
  } catch (e) {
    Object.assign(message, updateMessage(conversationId, message.id, { status: "failed", error: (e as Error).message }));
  }
  publish({ type: "message", message, conversation: conv });
  return message;
}

export function markRead(conversationId: string) {
  const conv = getConversation(conversationId);
  if (!conv || conv.unread === 0) return conv;
  // Also mark it read on the platform, so it doesn't stay unread in the native app.
  if (!conv.demo) {
    if (conv.platform === "telegram" && conv.source === "user") void markReadTelegramUser(conv.externalId);
    if (conv.platform === "messenger") void markSeenMessenger(conv.externalId, conv.accountId);
  }
  conv.unread = 0;
  putConversation(conv);
  publish({ type: "conversation", conversation: conv });
  return conv;
}
