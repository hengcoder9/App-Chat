import { onVercel, requireDeployEnv } from "./deploy-env";
import { fileDriver } from "./store-file";
import { mongoDriver } from "./store-mongo";
import type { ConversationChange, Driver } from "./store-types";
import type { Conversation, InboxEvent, Message, Payment, Subscription, User } from "./types";

export type { ConversationChange } from "./store-types";

/**
 * Where the app keeps its data: MongoDB when MONGODB_URI is set (Vercel), else data/db.json (one machine).
 * Every function returns a Promise. Returned objects are copies: change one, then put it back.
 */
export const usingMongo = () => Boolean(process.env.MONGODB_URI);

/**
 * On Vercel the file store would keep data in one instance's memory and lose it, so a missing
 * MONGODB_URI fails every call with a message naming it instead.
 */
function d(): Driver {
  if (usingMongo()) return mongoDriver;
  if (onVercel()) requireDeployEnv("MONGODB_URI");
  return fileDriver;
}

/** Runs a driver call so that a configuration error arrives as a rejected promise (callers' .catch sees it). */
const run = async <T>(f: (x: Driver) => Promise<T>): Promise<T> => f(d());

export const listConversations = (): Promise<Conversation[]> => run((x) => x.listConversations());
export const getConversation = (id: string): Promise<Conversation | undefined> => run((x) => x.getConversation(id));
/** Writes a whole conversation (creation, full edits). For counters and "last message", use updateConversation. */
export const putConversation = (c: Conversation): Promise<Conversation> => run((x) => x.putConversation(c));
/** Atomic change (see ConversationChange); returns the conversation as it is now, or undefined if it doesn't exist. */
export const updateConversation = (id: string, change: ConversationChange): Promise<Conversation | undefined> =>
  run((x) => x.updateConversation(id, change));
export const deleteConversation = (id: string): Promise<void> => run((x) => x.deleteConversation(id));

/** The last `limit` messages of a conversation, oldest first. */
export const listMessages = (conversationId: string, limit = 200): Promise<Message[]> => run((x) => x.listMessages(conversationId, limit));
export const messagesSince = (since: number): Promise<Message[]> => run((x) => x.messagesSince(since));
/** Adds a message; false if one with the same platform id is already stored. */
export const addMessage = (m: Message): Promise<boolean> => run((x) => x.addMessage(m));
/**
 * Changes a message. If patch.externalId is already used by another message of the chat,
 * the rest of the patch is applied without it (check result.externalId when it matters).
 */
export const updateMessage = (conversationId: string, id: string, patch: Partial<Message>): Promise<Message | undefined> =>
  run((x) => x.updateMessage(conversationId, id, patch));

export const getMeta = (key: string): Promise<string | number | undefined> => run((x) => x.getMeta(key));
export const metaWithPrefix = (prefix: string): Promise<Record<string, string | number>> => run((x) => x.metaWithPrefix(prefix));
export const setMeta = (key: string, value: string | number): Promise<void> => run((x) => x.setMeta(key, value));
export const deleteMeta = (keyOrPrefix: string, prefix = false): Promise<void> => run((x) => x.deleteMeta(keyOrPrefix, prefix));

export const countUsers = (): Promise<number> => run((x) => x.countUsers());
export const getUser = (id: string): Promise<User | undefined> => run((x) => x.getUser(id));
export const findUserByEmail = (email: string): Promise<User | undefined> => run((x) => x.findUserByEmail(email));
export const listUsers = (): Promise<User[]> => run((x) => x.listUsers());
export const putUser = (u: User): Promise<User> => run((x) => x.putUser(u));
export const deleteUser = (id: string): Promise<void> => run((x) => x.deleteUser(id));

/** Short-lived values shared by every instance (login steps, rate limits, markers). */
export const kvGet = <T>(key: string): Promise<T | undefined> => run((x) => x.kvGet<T>(key));
export const kvSet = <T>(key: string, value: T, ttlMs: number): Promise<void> => run((x) => x.kvSet(key, value, ttlMs));
export const kvDel = (key: string): Promise<void> => run((x) => x.kvDel(key));
/** Atomic +1; the counter starts at 1 (with ttlMs) when missing. Returns the new count. */
export const kvIncr = (key: string, ttlMs: number): Promise<number> => run((x) => x.kvIncr(key, ttlMs));
/** Compare-and-set: replaces an object value only while value[field] === equals. True when replaced. */
export const kvSetIf = <T>(key: string, value: T, ttlMs: number, field: string, equals: string | number): Promise<boolean> =>
  run((x) => x.kvSetIf(key, value, ttlMs, field, equals));
/** Deletes an object value only while value[field] === equals. True when deleted. */
export const kvDelIf = (key: string, field: string, equals: string | number): Promise<boolean> => run((x) => x.kvDelIf(key, field, equals));
export const tryLease = (name: string, owner: string, ttlMs: number): Promise<boolean> => run((x) => x.tryLease(name, owner, ttlMs));
export const releaseLease = (name: string, owner: string): Promise<void> => run((x) => x.releaseLease(name, owner));

/** Members' subscriptions: change them only through lib/billing.ts (it holds the lease that keeps changes in order). */
export const getSubscription = (userId: string): Promise<Subscription | undefined> => run((x) => x.getSubscription(userId));
export const listSubscriptions = (): Promise<Subscription[]> => run((x) => x.listSubscriptions());
export const addSubscriptionIfMissing = (s: Subscription): Promise<Subscription> => run((x) => x.addSubscriptionIfMissing(s));
export const putSubscription = (s: Subscription): Promise<void> => run((x) => x.putSubscription(s));
export const deleteSubscription = (userId: string): Promise<void> => run((x) => x.deleteSubscription(userId));

/** KHQR payments (lib/billing.ts). listPayments: newest first. */
export const getPayment = (id: string): Promise<Payment | undefined> => run((x) => x.getPayment(id));
export const putPayment = (p: Payment): Promise<void> => run((x) => x.putPayment(p));
export const listPayments = (limit: number, userId?: string): Promise<Payment[]> => run((x) => x.listPayments(limit, userId));

export const appendEvent = (e: InboxEvent): Promise<number> => run((x) => x.appendEvent(e));
export const eventsSince = (since: number, limit: number) => run((x) => x.eventsSince(since, limit));

/** A duplicate-key error (unique index): the thing is stored already. */
export const isDuplicateKey = (e: unknown) => (e as { code?: number } | null)?.code === 11000;

/**
 * Whether an error is probably temporary (database or network trouble), so a webhook should answer
 * 5xx and let the platform retry, rather than 200 and drop the message.
 */
export function isTransientError(e: unknown): boolean {
  const err = e as { name?: string; message?: string; code?: string; cause?: { code?: string } } | null;
  if (!err || isDuplicateKey(e)) return false;
  if (err.name === "DeployConfigError") return true; // fixed by setting the variable; the retry then works
  if (err.name?.startsWith("Mongo") || err.name === "BlobServiceNotAvailable" || err.name === "BlobServiceRateLimited") return true;
  const code = err.code ?? err.cause?.code ?? "";
  if (/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR_)/.test(code)) return true;
  return /fetch failed|timed? ?out|socket hang up|network/i.test(err.message ?? "");
}
