import type { Conversation, InboxEvent, Message, Payment, Subscription, User } from "./types";

/**
 * The storage the app runs on. Two drivers implement it:
 * - file (lib/store-file.ts): data/db.json, for one machine (your PC);
 * - mongo (lib/store-mongo.ts): MongoDB, when MONGODB_URI is set (Vercel, many short-lived instances).
 * Every call is async so both behave the same.
 */
export interface Driver {
  listConversations(): Promise<Conversation[]>;
  getConversation(id: string): Promise<Conversation | undefined>;
  putConversation(c: Conversation): Promise<Conversation>;
  /**
   * Applies a change to one conversation in a single atomic step (see ConversationChange), so
   * instances updating the same chat at once don't undo each other. Returns it as it is now;
   * undefined when it doesn't exist and change.create isn't given.
   */
  updateConversation(id: string, change: ConversationChange): Promise<Conversation | undefined>;
  deleteConversation(id: string): Promise<void>;

  /** The last `limit` messages, oldest first. */
  listMessages(conversationId: string, limit: number): Promise<Message[]>;
  /** Messages of every conversation with at >= since (for stats). */
  messagesSince(since: number): Promise<Message[]>;
  /** False when one with the same externalId is already stored in that conversation. */
  addMessage(m: Message): Promise<boolean>;
  updateMessage(conversationId: string, id: string, patch: Partial<Message>): Promise<Message | undefined>;

  getMeta(key: string): Promise<string | number | undefined>;
  /** All meta entries whose key starts with prefix. */
  metaWithPrefix(prefix: string): Promise<Record<string, string | number>>;
  setMeta(key: string, value: string | number): Promise<void>;
  deleteMeta(keyOrPrefix: string, prefix: boolean): Promise<void>;

  countUsers(): Promise<number>;
  getUser(id: string): Promise<User | undefined>;
  findUserByEmail(email: string): Promise<User | undefined>;
  listUsers(): Promise<User[]>;
  putUser(u: User): Promise<User>;
  deleteUser(id: string): Promise<void>;

  /** Short-lived values (login steps, rate limits, "missing" markers). Gone after ttlMs. */
  kvGet<T>(key: string): Promise<T | undefined>;
  kvSet<T>(key: string, value: T, ttlMs: number): Promise<void>;
  kvDel(key: string): Promise<void>;
  /** Adds 1 and returns the new count; the counter starts (with ttlMs) when it doesn't exist. */
  kvIncr(key: string, ttlMs: number): Promise<number>;
  /**
   * Compare-and-set for object values: replaces the value only while the stored one has
   * value[field] === equals. True when it was replaced.
   */
  kvSetIf<T>(key: string, value: T, ttlMs: number, field: string, equals: string | number): Promise<boolean>;
  /** Deletes the value only while value[field] === equals. True when it was deleted. */
  kvDelIf(key: string, field: string, equals: string | number): Promise<boolean>;
  /**
   * Takes or renews a lease: true when `owner` now holds `name` until now + ttlMs.
   * Free when nobody holds it or the holder's time ran out.
   */
  tryLease(name: string, owner: string, ttlMs: number): Promise<boolean>;
  releaseLease(name: string, owner: string): Promise<void>;

  /** Members' subscriptions (lib/billing.ts). One per user. */
  getSubscription(userId: string): Promise<Subscription | undefined>;
  listSubscriptions(): Promise<Subscription[]>;
  /** Stores it only if this user has none yet (atomically); returns the one stored now. */
  addSubscriptionIfMissing(s: Subscription): Promise<Subscription>;
  /** Replaces it (callers hold the user's billing lease). */
  putSubscription(s: Subscription): Promise<void>;
  deleteSubscription(userId: string): Promise<void>;

  /** KHQR payments (lib/billing.ts). */
  getPayment(id: string): Promise<Payment | undefined>;
  putPayment(p: Payment): Promise<void>;
  /** Newest first; only this user's when userId is given. */
  listPayments(limit: number, userId?: string): Promise<Payment[]>;

  /** Appends an event for the inbox to pick up; returns its sequence number (always increasing). */
  appendEvent(e: InboxEvent): Promise<number>;
  /** Events after `since`, oldest first, plus the oldest sequence still kept and the latest one. */
  eventsSince(since: number, limit: number): Promise<{ events: { seq: number; at: number; event: InboxEvent }[]; oldest: number; latest: number }>;
}

/**
 * A change to a conversation, applied atomically by updateConversation:
 * - `set`: fields to overwrite (undefined ones are left alone);
 * - `inc.unread`: added to unread after `set` (so set {unread: 0} + inc 1 gives 1);
 * - `last`: the latest message; lastAt only moves forward, and lastText follows it only
 *   when this message isn't older than the stored one;
 * - `create`: the conversation to start from when it doesn't exist yet (otherwise nothing happens).
 */
export interface ConversationChange {
  set?: Partial<Omit<Conversation, "id" | "lastAt" | "lastText">>;
  inc?: { unread?: number };
  last?: { at: number; text: string };
  create?: Conversation;
}

/** Drops undefined values, so "not given" never overwrites a stored field. */
export function definedOnly<T extends object>(o: T | undefined): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o ?? {})) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

/** The same change applied to a plain object (file driver, and new conversations in Mongo). */
export function applyConversationChange(c: Conversation, change: ConversationChange): Conversation {
  const next: Conversation = { ...c, ...definedOnly(change.set) };
  if (change.inc?.unread) next.unread = (next.unread ?? 0) + change.inc.unread;
  if (change.last) {
    if (change.last.at >= (next.lastAt ?? 0)) next.lastText = change.last.text;
    next.lastAt = Math.max(next.lastAt ?? 0, change.last.at);
  }
  return next;
}
