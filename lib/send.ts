import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { publish } from "./events";
import { scheduleDemoReply } from "./demo";
import { addMessage, getConversation, kvDel, kvIncr, listMessages, updateConversation, updateMessage } from "./store";
import { previewText } from "./ingest";
import { markSeenMessenger, sendMessenger, sendMessengerFile } from "./platforms/messenger";
import { markReadTelegramUser, sendTelegramUser, sendTelegramUserFile, sendTelegramUserSticker, sentStickerAttachment } from "./platforms/telegram-user";
import { sendTelegram, sendTelegramFile } from "./platforms/telegram";
import { saveUpload, type OutgoingFile } from "./uploads";
import type { Conversation, Message } from "./types";
import { accountOf } from "./tg-accounts";

type WithClientId = Message & { clientId?: string };

/** A sticker to send from a Telegram account chat (the picker's document id; type and emoji for the chat to show). */
export interface OutgoingSticker {
  id: string;
  mime?: string;
  emoji?: string;
}

/** A message this browser already sent with that placeholder id (a retry after a lost answer). */
async function sentBefore(conversationId: string, clientId: string): Promise<Message | undefined> {
  return (await listMessages(conversationId, 100)).find((m) => (m as WithClientId).clientId === clientId);
}

/**
 * Sends a reply (text, and optionally one file / voice message) through the conversation's platform.
 * `opts.sticker`: a sticker instead (no text or file; your Telegram accounts' chats only).
 * Returns the stored message (sent or failed) and the conversation as it is now.
 * `clientId` (the browser's placeholder id) makes a retry return the first message instead of sending twice.
 */
export async function sendToConversation(
  conversationId: string,
  text: string,
  file?: OutgoingFile,
  opts: { clientId?: string; by?: string; sticker?: OutgoingSticker } = {},
): Promise<{ message: Message; conversation: Conversation }> {
  const conv = await getConversation(conversationId);
  if (!conv) throw new Error("Conversation not found");
  const { clientId, by, sticker } = opts;
  // The route checks this first (and answers in the reader's language); only Telegram accounts can send stickers.
  if (sticker && (conv.platform !== "telegram" || conv.source !== "user" || conv.demo || text || file)) throw new Error("Stickers can only be sent alone, in Telegram account chats.");

  // Messenger has no captions: the file and the text are two messages there, so they are two here too
  // (each gets its own id and echo, and a failed text doesn't mark the delivered file as failed).
  if (file && text && conv.platform === "messenger" && !conv.demo) {
    await sendToConversation(conversationId, "", file, { clientId: clientId && `${clientId}:file`, by });
    return sendToConversation(conversationId, text, undefined, { clientId, by });
  }

  const claim = clientId ? `send:${conversationId}:${clientId}` : undefined;
  if (clientId && claim) {
    const prior = await sentBefore(conversationId, clientId);
    if (prior) return { message: prior, conversation: conv };
    // Two copies of the same request at once: only the first sends.
    if ((await kvIncr(claim, 10 * 60_000)) > 1) throw new Error("This message is already being sent.");
  }

  let message: WithClientId;
  let shown: Conversation | undefined;
  try {
    // Keep a copy, so the chat can show what was sent (and play / open it).
    const attachments = file ? [await saveUpload(file, { conversationId, by })] : sticker ? [sentStickerAttachment(accountOf(conv), sticker)] : undefined;
    message = {
      id: randomUUID(),
      conversationId,
      platform: conv.platform,
      direction: "out",
      text,
      attachments,
      at: Date.now(),
      status: "sending",
      ...(clientId ? { clientId } : {}),
    };
    // Only the last message and unread change, atomically: a whole-conversation write would undo
    // a title, photo or incoming message saved by another instance meanwhile (or bring back a deleted chat).
    shown = await updateConversation(conversationId, { last: { at: message.at, text: previewText(text, attachments) }, set: { unread: 0 } });
    if (!shown) throw new Error("Conversation not found");
    await addMessage(message);
  } catch (e) {
    // Nothing was sent: let a retry with the same id go through.
    if (claim) await kvDel(claim).catch(() => {});
    throw e;
  }
  await publish({ type: "message", message, conversation: shown });

  let patch: Partial<Message>;
  try {
    let externalId: string;
    if (conv.demo) {
      externalId = `demo-${message.id}`;
      scheduleDemoReply(conv.id);
    } else if (sticker) {
      externalId = await sendTelegramUserSticker(accountOf(conv), conv.externalId, sticker.id);
    } else if (file && conv.platform === "telegram") {
      externalId = conv.source === "user" ? await sendTelegramUserFile(accountOf(conv), conv.externalId, file, text) : await sendTelegramFile(conv.externalId, file, text);
    } else if (file) {
      externalId = await sendMessengerFile(conv.externalId, file, conv.accountId);
    } else if (conv.platform === "telegram") {
      externalId = conv.source === "user" ? await sendTelegramUser(accountOf(conv), conv.externalId, text) : await sendTelegram(conv.externalId, text);
    } else {
      externalId = await sendMessenger(conv.externalId, text, conv.accountId);
    }
    patch = { status: "sent", externalId };
    // A sent sticker's file is the message's from now on (the same stored copy), as for stickers received.
    if (sticker) patch.attachments = [sentStickerAttachment(accountOf(conv), sticker, externalId)];
  } catch (e) {
    patch = { status: "failed", error: (e as Error).message };
  }
  // The platform has the message now: a store hiccup here must not report a delivered message as failed
  // (the browser would offer to send it again).
  try {
    message = (await updateMessage(conversationId, message.id, patch)) ?? { ...message, ...patch };
  } catch (e) {
    console.error("[send] couldn't save the send result:", (e as Error).message);
    message = { ...message, ...patch };
  }
  // Read it again: an echo or a reply may have changed the conversation while we were sending.
  const conversation = (await getConversation(conversationId).catch(() => undefined)) ?? shown;
  await publish({ type: "message", message, conversation });
  return { message, conversation };
}

export async function markRead(conversationId: string): Promise<Conversation | undefined> {
  const conv = await getConversation(conversationId);
  // A chat marked as unread in Telegram counts too: opening it drops the mark, as in Telegram.
  if (!conv || (conv.unread === 0 && !conv.tgUnreadMark)) return conv;
  // Also mark it read on the platform, so it doesn't stay unread in the native app.
  // after(): the browser needn't wait for that, but it must still finish on serverless.
  if (!conv.demo) {
    if (conv.platform === "telegram" && conv.source === "user") after(() => markReadTelegramUser(accountOf(conv), conv.externalId, Boolean(conv.tgUnreadMark)));
    if (conv.platform === "messenger") after(() => markSeenMessenger(conv.externalId, conv.accountId).catch(() => {}));
  }
  // Only unread changes: a message arriving meanwhile keeps its lastText/lastAt.
  const updated = await updateConversation(conversationId, { set: conv.tgUnreadMark ? { unread: 0, tgUnreadMark: false } : { unread: 0 } });
  if (updated) await publish({ type: "conversation", conversation: updated });
  return updated;
}
