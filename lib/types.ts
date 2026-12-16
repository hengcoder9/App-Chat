export type Platform = "telegram" | "messenger";

export type MessageStatus = "sending" | "sent" | "failed";

export interface Attachment {
  kind: "image" | "video" | "audio" | "file" | "sticker" | "location" | "other";
  url?: string;
  label?: string;
  /** File name, MIME type, size in bytes and (audio/video) length in seconds, when known. */
  name?: string;
  mime?: string;
  size?: number;
  duration?: number;
  /** Recorded voice message. */
  voice?: boolean;
}

export interface Message {
  id: string;
  conversationId: string;
  platform: Platform;
  /** Id of the message on the source platform, used to drop duplicates. */
  externalId?: string;
  direction: "in" | "out";
  senderName?: string;
  text: string;
  attachments?: Attachment[];
  at: number;
  status?: MessageStatus;
  error?: string;
}

export interface Conversation {
  id: string;
  platform: Platform;
  /** Chat id on the source platform (Telegram chat id, Messenger PSID). */
  externalId: string;
  title: string;
  subtitle?: string;
  avatarUrl?: string;
  lastText: string;
  lastAt: number;
  unread: number;
  /** Sample conversation: replies are simulated, nothing leaves the app. */
  demo?: boolean;
  /** Telegram only: "bot" (Bot API) or "user" (your own account, MTProto). Missing = bot. */
  source?: "bot" | "user";
  /** Messenger only: the Facebook Page this conversation belongs to. */
  accountId?: string;
}

export type InboxEvent =
  | { type: "message"; message: Message; conversation: Conversation }
  | { type: "conversation"; conversation: Conversation }
  | { type: "reset" };

export interface PlatformStatus {
  configured: boolean;
  connected: boolean;
  account?: string;
  mode?: string;
  error?: string;
}

export interface TelegramLoginState {
  step: "idle" | "starting" | "qr" | "code" | "password" | "done" | "error";
  method?: "qr" | "phone";
  qrSvg?: string;
  qrExpires?: number;
  phone?: string;
  passwordHint?: string;
  error?: string;
}

export interface FacebookPage {
  id: string;
  name: string;
  picture?: string;
  /** Sealed (encrypted) Page access token. Never sent to the browser. */
  token: string;
  connectedAt: number;
}

export interface AppStatus {
  telegram: PlatformStatus;
  /** ownerId: app user who connected the account (missing on older connections). */
  telegramUser: PlatformStatus & { available: boolean; login: TelegramLoginState; ownerId?: string };
  messenger: PlatformStatus & { oauthAvailable: boolean; pages: { id: string; name: string; picture?: string }[] };
  demo: boolean;
  publicUrl?: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  /** scrypt$<salt hex>$<hash hex> */
  passwordHash: string;
  /** Bumped on password change / "sign out everywhere" to invalidate old sessions. */
  sessionVersion: number;
  createdAt: number;
  /** "admin" can manage API apps, connected accounts and users. Missing on old data. */
  role?: "admin" | "member";
  /** Short "about me" text shown on the profile. */
  bio?: string;
  /** Profile photo: MIME type (checked from the bytes), base64 data, and when it was set (cache-busting). */
  avatar?: { type: "image/jpeg" | "image/png" | "image/webp"; data: string; at: number };
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  bio?: string;
  /** Versioned URL of the profile photo, if there is one. */
  avatarUrl?: string;
}
