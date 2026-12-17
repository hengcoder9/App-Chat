import { MongoClient, type Collection, type Db } from "mongodb";
import { applyConversationChange, definedOnly, type ConversationChange, type Driver } from "./store-types";
import type { Conversation, InboxEvent, Message, Payment, Subscription, User } from "./types";

/*
 * MongoDB driver (MONGODB_URI). Safe with many short-lived instances at once:
 * - a message's (conversationId, externalId) is unique, so a duplicate delivery is refused atomically;
 * - events are numbered from one shared counter;
 * - leases and counters are single atomic updates.
 * Short-lived values (kv), leases and events expire by themselves (TTL indexes).
 */

const DB_NAME = process.env.MONGODB_DB || "chating";
const MAX_MESSAGES_PER_CHAT = 2000;
/** Events are kept this long; a tab that was away longer reloads everything. */
const EVENT_TTL_SECONDS = 3600;

type WithId<T> = T & { _id: string };
interface MetaDoc { _id: string; value: string | number }
interface KvDoc { _id: string; value: unknown; expiresAt: Date }
interface EventDoc { _id: number; event: InboxEvent; at: Date }
interface CounterDoc { _id: string; seq: number }

interface MongoState {
  client?: Promise<MongoClient>;
  ready?: Promise<Db>;
}
const g = globalThis as unknown as { __mongo?: MongoState };
const st: MongoState = (g.__mongo ??= {});

function db(): Promise<Db> {
  if (!st.ready) {
    // Short timeouts: if Atlas can't be reached (e.g. Network Access doesn't allow 0.0.0.0/0),
    // requests fail in seconds with a clear error instead of hanging for the 30 s default.
    st.client = new MongoClient(process.env.MONGODB_URI!, {
      maxPoolSize: 5,
      appName: "chating",
      serverSelectionTimeoutMS: 5_000,
      connectTimeoutMS: 5_000,
    }).connect();
    st.ready = st.client
      .then(async (c) => {
        const d = c.db(DB_NAME);
        await Promise.all([
          d.collection("conversations").createIndex({ lastAt: -1 }),
          d.collection("messages").createIndex({ conversationId: 1, at: 1 }),
          d.collection("messages").createIndex({ at: 1 }),
          d.collection("messages").createIndex(
            { conversationId: 1, externalId: 1 },
            { unique: true, partialFilterExpression: { externalId: { $type: "string" } } },
          ),
          d.collection("users").createIndex({ email: 1 }, { unique: true }),
          d.collection("kv").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
          d.collection("events").createIndex({ at: 1 }, { expireAfterSeconds: EVENT_TTL_SECONDS }),
          d.collection("payments").createIndex({ createdAt: -1 }),
          d.collection("payments").createIndex({ userId: 1, createdAt: -1 }),
        ]);
        return d;
      })
      .catch((e) => {
        st.ready = undefined; // try again on the next request
        throw e;
      });
  }
  return st.ready;
}

const col = async <T extends { _id: string | number }>(name: string) => (await db()).collection<T>(name);
const conversations = () => col<WithId<Conversation>>("conversations");
const messages = () => col<WithId<Message>>("messages");
const meta = () => col<MetaDoc>("meta");
const users = () => col<WithId<User>>("users");
const kv = () => col<KvDoc>("kv");
const events = () => col<EventDoc>("events");
const counters = () => col<CounterDoc>("counters");
const subscriptions = () => col<WithId<Subscription>>("subscriptions");
const payments = () => col<WithId<Payment>>("payments");

/** Drops Mongo's _id so callers get the plain app object. */
function plain<T>(doc: (T & { _id?: unknown }) | null | undefined): T | undefined {
  if (!doc) return undefined;
  const { _id: _ignored, ...rest } = doc;
  void _ignored;
  return rest as T;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

/** A field name safe to use in a query path (no dots or operators). */
function plainField(field: string) {
  if (!/^[A-Za-z0-9_]+$/.test(field)) throw new Error(`Bad field name: ${field}`);
  return field;
}

/**
 * The change as one update pipeline stage, so it is applied atomically on the server.
 * Values go in as $literal: a title like "$money" must not be read as a field path.
 * Every expression in one $set stage sees the document as it was, so lastText compares
 * against the old lastAt.
 */
function conversationUpdate(change: ConversationChange): Record<string, unknown> | null {
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(definedOnly(change.set))) set[k] = { $literal: v };
  if (change.inc?.unread) set.unread = { $add: [{ $ifNull: [set.unread ?? "$unread", 0] }, change.inc.unread] };
  if (change.last) {
    const { at, text } = change.last;
    set.lastText = { $cond: [{ $gte: [at, { $ifNull: ["$lastAt", 0] }] }, { $literal: text }, "$lastText"] };
    set.lastAt = { $max: [{ $ifNull: ["$lastAt", 0] }, at] };
  }
  return Object.keys(set).length ? set : null;
}

export const mongoDriver: Driver = {
  async listConversations() {
    return (await (await conversations()).find({}).sort({ lastAt: -1 }).toArray()).map((d) => plain<Conversation>(d)!);
  },
  async getConversation(id) {
    return plain<Conversation>(await (await conversations()).findOne({ _id: id }));
  },
  async putConversation(c) {
    await (await conversations()).replaceOne({ _id: c.id }, { ...c }, { upsert: true });
    return c;
  },
  async updateConversation(id, change) {
    const c = await conversations();
    const set = conversationUpdate(change);
    const update = () =>
      set ? c.findOneAndUpdate({ _id: id }, [{ $set: set }], { returnDocument: "after" }) : c.findOne({ _id: id });
    const doc = await update();
    if (doc || !change.create) return plain<Conversation>(doc);
    // New conversation: insert it whole. If another instance created it a moment ago, apply the change to theirs.
    const fresh = applyConversationChange({ ...change.create, id }, change);
    try {
      await c.insertOne({ ...(definedOnly(fresh) as Conversation), _id: id });
      return fresh;
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return plain<Conversation>(await update());
    }
  },
  async deleteConversation(id) {
    await (await conversations()).deleteOne({ _id: id });
    await (await messages()).deleteMany({ conversationId: id });
  },

  async listMessages(conversationId, limit) {
    const docs = await (await messages()).find({ conversationId }).sort({ at: -1 }).limit(limit).toArray();
    return docs.reverse().map((d) => plain<Message>(d)!);
  },
  async messagesSince(since) {
    return (await (await messages()).find({ at: { $gte: since } }).sort({ at: 1 }).toArray()).map((d) => plain<Message>(d)!);
  },
  async addMessage(m) {
    const c = await messages();
    try {
      await c.insertOne({ ...m, _id: m.id });
    } catch (e) {
      if (isDuplicate(e)) return false;
      throw e;
    }
    // Keep at most MAX_MESSAGES_PER_CHAT per chat (checked now and then, not on every insert).
    if (Math.random() < 0.05) {
      const n = await c.countDocuments({ conversationId: m.conversationId });
      if (n > MAX_MESSAGES_PER_CHAT) {
        const old = await c.find({ conversationId: m.conversationId }, { projection: { _id: 1 } }).sort({ at: 1 }).limit(n - MAX_MESSAGES_PER_CHAT).toArray();
        await c.deleteMany({ _id: { $in: old.map((d) => d._id) } });
      }
    }
    return true;
  },
  async updateMessage(conversationId, id, patch) {
    const { id: _id, conversationId: _c, ...fields } = patch;
    void _id;
    void _c;
    const c = await messages();
    try {
      return plain<Message>(await c.findOneAndUpdate({ _id: id, conversationId }, { $set: fields }, { returnDocument: "after" }));
    } catch (e) {
      if (!isDuplicate(e) || fields.externalId === undefined) throw e;
      // Another message of this chat already has that platform id (unique index): it is stored
      // already, so keep the rest of the change (e.g. the status) without the id.
      const { externalId: _x, ...rest } = fields;
      void _x;
      if (!Object.keys(rest).length) return plain<Message>(await c.findOne({ _id: id, conversationId }));
      return plain<Message>(await c.findOneAndUpdate({ _id: id, conversationId }, { $set: rest }, { returnDocument: "after" }));
    }
  },

  async getMeta(key) {
    return (await (await meta()).findOne({ _id: key }))?.value;
  },
  async metaWithPrefix(prefix) {
    const out: Record<string, string | number> = {};
    for (const d of await (await meta()).find({ _id: { $regex: `^${escapeRegex(prefix)}` } }).toArray()) out[d._id] = d.value;
    return out;
  },
  async setMeta(key, value) {
    await (await meta()).updateOne({ _id: key }, { $set: { value } }, { upsert: true });
  },
  async deleteMeta(keyOrPrefix, prefix) {
    const c = await meta();
    if (prefix) await c.deleteMany({ _id: { $regex: `^${escapeRegex(keyOrPrefix)}` } });
    else await c.deleteOne({ _id: keyOrPrefix });
  },

  async countUsers() {
    return (await users()).countDocuments({});
  },
  async getUser(id) {
    return plain<User>(await (await users()).findOne({ _id: id }));
  },
  async findUserByEmail(email) {
    return plain<User>(await (await users()).findOne({ email: email.trim().toLowerCase() }));
  },
  async listUsers() {
    return (await (await users()).find({}).sort({ createdAt: 1 }).toArray()).map((d) => plain<User>(d)!);
  },
  async putUser(u) {
    await (await users()).replaceOne({ _id: u.id }, { ...u }, { upsert: true });
    return u;
  },
  async deleteUser(id) {
    await (await users()).deleteOne({ _id: id });
  },

  async getSubscription(userId) {
    return plain<Subscription>(await (await subscriptions()).findOne({ _id: userId }));
  },
  async listSubscriptions() {
    return (await (await subscriptions()).find({}).toArray()).map((d) => plain<Subscription>(d)!);
  },
  async addSubscriptionIfMissing(sub) {
    const c = await subscriptions();
    try {
      // $setOnInsert: an existing subscription is never changed here.
      const d = await c.findOneAndUpdate({ _id: sub.userId }, { $setOnInsert: { ...(definedOnly(sub) as Subscription) } }, { upsert: true, returnDocument: "after" });
      return plain<Subscription>(d) ?? sub;
    } catch (e) {
      // Two instances inserting at once: one wins, the other reads the winner's.
      if (!isDuplicate(e)) throw e;
      return plain<Subscription>(await c.findOne({ _id: sub.userId })) ?? sub;
    }
  },
  async putSubscription(sub) {
    await (await subscriptions()).replaceOne({ _id: sub.userId }, { ...(definedOnly(sub) as Subscription) }, { upsert: true });
  },
  async deleteSubscription(userId) {
    await (await subscriptions()).deleteOne({ _id: userId });
  },

  async getPayment(id) {
    return plain<Payment>(await (await payments()).findOne({ _id: id }));
  },
  async putPayment(p) {
    await (await payments()).replaceOne({ _id: p.id }, { ...(definedOnly(p) as Payment) }, { upsert: true });
  },
  async listPayments(limit, userId) {
    const docs = await (await payments()).find(userId ? { userId } : {}).sort({ createdAt: -1 }).limit(limit).toArray();
    return docs.map((d) => plain<Payment>(d)!);
  },

  async kvGet<T>(key: string) {
    // TTL deletion runs about once a minute, so check the time too.
    const d = await (await kv()).findOne({ _id: key, expiresAt: { $gt: new Date() } });
    return d?.value as T | undefined;
  },
  async kvSet(key, value, ttlMs) {
    await (await kv()).updateOne({ _id: key }, { $set: { value, expiresAt: new Date(Date.now() + ttlMs) } }, { upsert: true });
  },
  async kvDel(key) {
    await (await kv()).deleteOne({ _id: key });
  },
  async kvIncr(key, ttlMs) {
    const c = await kv();
    const now = new Date();
    // An expired counter that TTL hasn't removed yet starts over.
    await c.deleteOne({ _id: key, expiresAt: { $lte: now } });
    try {
      const d = await c.findOneAndUpdate(
        { _id: key },
        { $inc: { value: 1 } as never, $setOnInsert: { expiresAt: new Date(now.getTime() + ttlMs) } },
        { upsert: true, returnDocument: "after" },
      );
      return Number(d?.value ?? 1);
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      const d = await c.findOneAndUpdate({ _id: key }, { $inc: { value: 1 } as never }, { returnDocument: "after" });
      return Number(d?.value ?? 1);
    }
  },
  async kvSetIf(key, value, ttlMs, field, equals) {
    const now = new Date();
    const r = await (await kv()).updateOne(
      { _id: key, expiresAt: { $gt: now }, [`value.${plainField(field)}`]: equals },
      { $set: { value, expiresAt: new Date(now.getTime() + ttlMs) } },
    );
    return r.matchedCount === 1;
  },
  async kvDelIf(key, field, equals) {
    const r = await (await kv()).deleteOne({ _id: key, expiresAt: { $gt: new Date() }, [`value.${plainField(field)}`]: equals });
    return r.deletedCount === 1;
  },
  async tryLease(name, owner, ttlMs) {
    const now = new Date();
    try {
      // Matches when it's ours or has run out; otherwise the upsert hits the existing _id and fails.
      await (await kv()).updateOne(
        { _id: `lease:${name}`, $or: [{ value: owner }, { expiresAt: { $lte: now } }] },
        { $set: { value: owner, expiresAt: new Date(now.getTime() + ttlMs) } },
        { upsert: true },
      );
      return true;
    } catch (e) {
      if (isDuplicate(e)) return false;
      throw e;
    }
  },
  async releaseLease(name, owner) {
    await (await kv()).deleteOne({ _id: `lease:${name}`, value: owner });
  },

  async appendEvent(event) {
    const c = await counters();
    const d = await c.findOneAndUpdate({ _id: "events" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    const seq = d!.seq;
    await (await events()).insertOne({ _id: seq, event, at: new Date() });
    return seq;
  },
  async eventsSince(since, limit) {
    const c = await events();
    const [list, first, counter] = await Promise.all([
      c.find({ _id: { $gt: since } }).sort({ _id: 1 }).limit(limit).toArray(),
      c.find({}).sort({ _id: 1 }).limit(1).toArray(),
      (await counters()).findOne({ _id: "events" }),
    ]);
    const latest = counter?.seq ?? 0;
    return { events: list.map((d) => ({ seq: d._id, at: d.at.getTime(), event: d.event })), oldest: first[0]?._id ?? latest + 1, latest };
  },
};
