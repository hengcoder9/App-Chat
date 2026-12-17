"use client";

import { acctParam } from "@/lib/tg-accounts";
import Sticker from "./Sticker";

/** Link to a custom emoji's file, fetched with one of your Telegram accounts (app/api/telegram/emoji). */
export const customEmojiUrl = (id: string, acct: string) => `/api/telegram/emoji?id=${encodeURIComponent(id)}${acctParam(acct)}`;

/**
 * A Telegram custom emoji inside message text, about the size of the text around it (big: a message of only
 * 1-3 of them, as Telegram shows it). Its original characters show until it's ready, and if it can't be shown;
 * once it shows they stay in the page (invisible), so copying the message's text keeps them.
 */
export default function CustomEmoji({ id, acct, text, big }: { id: string; acct: string; text: string; big?: boolean }) {
  return (
    <Sticker
      src={customEmojiUrl(id, acct)}
      alt={text}
      keepFallback
      fallback={big ? <span className="text-[2.4em] leading-none">{text}</span> : text}
      className={big ? "mx-0.5 inline-block size-[3em] align-middle" : "inline-block size-[1.25em] align-middle"}
    />
  );
}
