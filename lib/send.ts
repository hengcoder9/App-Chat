import { randomUUID } from "node:crypto";
import { publish } from "./events";
import { scheduleDemoReply } from "./demo";
import { addMessage, getConversation, putConversation, updateMessage } from "./store";
import { markSeenMessenger, sendMessenger } from "./platforms/messenger";
import { markReadTelegramUser, sendTelegramUser } from "./platforms/telegram-user";
import { sendTelegram } from "./platforms/telegram";
import type { Message } from "./types";

/** Sends a reply through whichever platform the conversation belongs to. */
export async function sendToConversation(conversationId: string, text: string): Promise<Message> {
  const conv = getConversation(conversationId);
  if (!conv) throw new Error("Conversation not found");

  const message: Message = {
    id: randomUUID(),
    conversationId,
    platform: conv.platform,
    direction: "out",
    text,
    at: Date.now(),
    status: "sending",
  };
  addMessage(message);
  Object.assign(conv, { lastText: text, lastAt: message.at, unread: 0 });
  putConversation(conv);
  publish({ type: "message", message, conversation: conv });

  try {
    let externalId: string;
    if (conv.demo) {
      externalId = `demo-${message.id}`;
      scheduleDemoReply(conv.id, text);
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
