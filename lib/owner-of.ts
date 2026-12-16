import { accountOf } from "./tg-accounts";
import type { Conversation } from "./types";

/*
 * Who a chat belongs to. Shared by the server (lib/ownership.ts, which enforces it) and the inbox
 * (the admin's member filter), so both read ownership the same way. No server imports here.
 *
 * - A Telegram account's chats belong to the person who connected that account.
 * - A Facebook Page's chats belong to the person who connected that Page.
 * - The Telegram bot is set up by an admin for the whole app: its chats are APP_OWNER (admins only).
 *   So is anything whose account or Page has no recorded owner (e.g. a Page reached through
 *   MESSENGER_PAGE_ACCESS_TOKEN).
 * - Sample chats belong to EVERYONE.
 */

export const APP_OWNER = "@app";
export const EVERYONE = "@everyone";

/** Owner (app user id) of each Telegram account id and of each Facebook Page id. */
export interface OwnerMaps {
  tg: Record<string, string>;
  pages: Record<string, string>;
}

export function ownerOf(c: Pick<Conversation, "platform" | "source" | "accountId" | "demo">, m: OwnerMaps): string {
  if (c.demo) return EVERYONE;
  if (c.platform === "telegram") return c.source === "user" ? (m.tg[accountOf(c)] ?? APP_OWNER) : APP_OWNER;
  return (c.accountId && m.pages[c.accountId]) || APP_OWNER;
}

/** Admins see everything; members see sample chats and what they own. */
export function canSeeOwner(viewer: { id: string; role: "admin" | "member" }, owner: string): boolean {
  return viewer.role === "admin" || owner === EVERYONE || owner === viewer.id;
}
