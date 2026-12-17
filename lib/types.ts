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
  /** Photo/video size in pixels, when known: the chat reserves the box before the file loads. */
  width?: number;
  height?: number;
  /**
   * A tiny blurry copy ("data:image/jpeg;base64,…", ~1–2 KB) shown until the real photo or video loads.
   * Stickers: a small WebP/JPEG thumb or an SVG outline ("data:image/svg+xml,…"), shown until the sticker plays.
   */
  preview?: string;
  /** Stickers: the emoji it stands for (the label also starts with it, for chat-list previews). */
  emoji?: string;
}

/** A Telegram custom emoji in a message's text: UTF-16 offset and length (as JS strings count), and its document id. */
export interface CustomEmojiRange {
  offset: number;
  length: number;
  id: string;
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
  /** Telegram custom emoji in `text` (only when there are any): drawn over their fallback characters. */
  emoji?: CustomEmojiRange[];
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
  /*
   * Your own Telegram accounts only, for chat folders (TgFolder): the kind of chat, whether the person is
   * in your contacts, and whether the chat is muted / archived / marked as unread in Telegram. Missing until
   * a sync has seen it.
   */
  tgKind?: "user" | "bot" | "group" | "channel";
  tgContact?: boolean;
  tgMuted?: boolean;
  tgArchived?: boolean;
  /** "Mark as unread" in Telegram: such a chat counts as unread for folders even with no unread messages. */
  tgUnreadMark?: boolean;
  /**
   * Your own Telegram accounts, chats with a person only (not bots, groups, channels or Saved Messages):
   * the person's public username (without @) and the phone number Telegram shares with you (digits, no +).
   * For the chat header's call menu. Missing when Telegram doesn't share them.
   */
  tgUsername?: string;
  tgPhone?: string;
  /** Same chats: true for a deleted account or Telegram's service account (777000), which can't be called at all. */
  tgNoCall?: boolean;
}

/**
 * A chat folder of one Telegram account, as set up in the Telegram app. Peers are chat ids (Conversation.externalId).
 * A chat is in it if it is pinned or included; else not if excluded; else if its kind matches a flag and
 * none of the exclude* flags rule it out.
 */
export interface TgFolder {
  id: number;
  title: string;
  emoticon?: string;
  pinned: string[];
  include: string[];
  exclude: string[];
  contacts?: boolean;
  nonContacts?: boolean;
  groups?: boolean;
  broadcasts?: boolean;
  bots?: boolean;
  excludeMuted?: boolean;
  excludeRead?: boolean;
  excludeArchived?: boolean;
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

/** One signed-in (or signed-out-by-Telegram) Telegram account. id: "main" or 8 hex characters. */
export interface TelegramAccount {
  id: string;
  /** Display name and @username or phone. */
  name?: string;
  connected: boolean;
  /** Why its session was dropped: sign in again. */
  error?: string;
  /** The app user who signed this account in, and when (missing for accounts connected before this was recorded). */
  ownerId?: string;
  ownerName?: string;
  connectedAt?: number;
  lastSync?: number;
  syncError?: string;
  /** New messages arrive over a connection kept open while inboxes are looked at (one machine only, never on Vercel). */
  live?: boolean;
}

export interface FacebookPage {
  id: string;
  name: string;
  picture?: string;
  /** Sealed (encrypted) Page access token. Never sent to the browser. */
  token: string;
  connectedAt: number;
  /** The app user who connected it (missing for Pages connected before this was recorded); the name is added for the browser. */
  connectedBy?: string;
  connectedByName?: string;
  /** Whether the Page is subscribed to this app's webhook (messages reach the inbox), and why not. */
  subscribed?: boolean;
  subscribeError?: string;
  /** Facebook refused the Page's token (password changed, app removed…): connect the Page again. */
  tokenError?: string;
  /** Last time the Page was checked. */
  checkedAt?: number;
}

/** A connected Page as the browser sees it (no token). */
export type FacebookPageInfo = Omit<FacebookPage, "token">;

/** How far the Messenger setup has got (see the Facebook card's checklist). */
export interface MessengerSetup {
  /** App ID and App secret are saved. */
  app: boolean;
  /** A verify token is saved (Meta needs it to verify the webhook). */
  verifyTokenSet: boolean;
  /** Admins only: the verify token to paste into Meta. */
  verifyToken?: string;
  /** When Meta last verified the webhook URL. */
  verifiedAt?: number;
  /** When the last signed webhook call from Meta arrived. */
  lastEventAt?: number;
}

export interface AppStatus {
  telegram: PlatformStatus;
  /**
   * Your own Telegram accounts. The top-level fields sum them up (connected if any is; ownerId of the first);
   * `accounts` has each one. ownerId: app user who connected it (missing on older connections).
   */
  telegramUser: PlatformStatus & { available: boolean; login: TelegramLoginState; ownerId?: string; accounts: TelegramAccount[]; live?: boolean };
  messenger: PlatformStatus & { oauthAvailable: boolean; pages: FacebookPageInfo[]; setup: MessengerSetup };
  demo: boolean;
  publicUrl?: string;
  /**
   * How inboxes should ask for changes: "wait" (GET /api/updates?wait=1 is held until the next change,
   * one machine only) or "poll" (it answers at once: ask again every few seconds, as on Vercel).
   */
  updates?: "wait" | "poll";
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

/* ---------------- Subscriptions (members pay with AnajakPay KHQR; admins never pay) ---------------- */

export type PlanId = "1m" | "3m" | "6m" | "12m" | "lifetime";

/** A plan as the browser sees it (prices come from lib/billing.ts only). */
export interface PlanView {
  id: PlanId;
  label: string;
  months?: number;
  lifetime?: boolean;
  priceUsd: number;
  /** Price per month, for the plan cards (none for lifetime). */
  perMonthUsd?: number;
  bestValue?: boolean;
}

/**
 * A member's time, stored on its own (not on the User), so a profile edit can never write back an old copy
 * over a payment that was just granted. Changed only under the lease "billing-sub-<userId>" (lib/billing.ts).
 */
export interface Subscription {
  userId: string;
  /** End of the free trial. */
  trialUntil: number;
  /** End of paid (or admin-given) time. */
  paidUntil?: number;
  lifetime?: boolean;
  /** Ids of the payments already added to this subscription (most recent last), so none is ever added twice. */
  applied?: string[];
  createdAt: number;
  updatedAt: number;
}

export type PaymentStatus = "pending" | "paid" | "underpaid" | "expired" | "failed";

/** One KHQR payment. id is our transaction_id at AnajakPay. No secrets are stored here. */
export interface Payment {
  id: string;
  userId: string;
  plan: PlanId;
  amountUsd: number;
  status: PaymentStatus;
  createdAt: number;
  /** When the QR code stops being valid (about 3 minutes after it was made). */
  expiresAt: number;
  /** The KHQR (EMV) text and AnajakPay's hosted image of it, to show the same QR again. */
  qr?: string;
  qrUrl?: string;
  paidAt?: number;
  /** When the time was added to the member's subscription (exactly once). */
  appliedAt?: number;
  /** The plan's end after it was added (lifetime: grantedLifetime). */
  grantedUntil?: number;
  grantedLifetime?: boolean;
  /** How we learned it was paid. */
  source?: "callback" | "poll";
  /** What the gateway reported. */
  paidAmount?: string;
  currency?: string;
  md5?: string;
  externalRef?: string;
  bakonghash?: string;
  sender?: string;
  /** Why it failed or was not granted. */
  error?: string;
  /**
   * Something an admin should look at although the payment went through: e.g. paid while the member already had
   * lifetime access (a refund?), or a callback that reported another currency or amount than the status check did.
   */
  review?: string;
}

/** What a user may do right now. Admins are always active. */
export interface Access {
  role: "admin" | "member";
  active: boolean;
  kind: "admin" | "trial" | "paid" | "lifetime" | "expired";
  /** End of the current trial / plan (or when it ended, for expired). */
  until?: number;
  /** Whole days left (rounded up), while trial or paid. */
  daysLeft?: number;
  /** Expired after only the free trial (never had paid time). */
  trialEnded?: boolean;
}

/** GET /api/billing. */
export interface BillingInfo {
  access: Access;
  plans: PlanView[];
  /** Payments can be made (AnajakPay keys are set on the server). */
  setUp: boolean;
  trialDays: number;
  /**
   * The member's latest payment that is still open: a QR that may still be paid (or was paid at the last second),
   * or one paid whose time is being added. The plans screen keeps checking it, so a payment made while the page
   * was closed is still picked up.
   */
  openPayment?: PaymentView;
}

/** A payment as its owner (or an admin) sees it. */
export interface PaymentView {
  id: string;
  plan: PlanId;
  planLabel: string;
  amountUsd: number;
  status: PaymentStatus;
  createdAt: number;
  expiresAt: number;
  paidAt?: number;
  grantedUntil?: number;
  grantedLifetime?: boolean;
  error?: string;
}
