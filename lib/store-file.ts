import fs from "node:fs";
import path from "node:path";
import { applyConversationChange, type Driver } from "./store-types";
import type { Conversation, InboxEvent, Message, Payment, Subscription, User } from "./types";

/*
 * JSON-file driver: data/db.json, kept in memory and written 150 ms after a change.
 * For one machine (your PC, or one hosting account). Short-lived values and events live in memory.
 * Leases are files (data/leases), so even two copies of the app on the same machine never use the same
 * Telegram login at once.
 */

interface DB {
  conversations: Record<string, Conversation>;
  messages: Record<string, Message[]>;
  meta: Record<string, string | number>;
  users: Record<string, User>;
  subscriptions: Record<string, Subscription>;
  payments: Record<string, Payment>;
}

const FILE = path.join(process.cwd(), "data", "db.json");
const MAX_MESSAGES_PER_CHAT = 2000;
const MAX_EVENTS = 1000;

interface FileState {
  db?: DB;
  timer?: NodeJS.Timeout;
  kv: Map<string, { value: unknown; until: number }>;
  events: { seq: number; at: number; event: InboxEvent }[];
  seq: number;
}
const g = globalThis as unknown as { __fileStore?: FileState };
const st: FileState = (g.__fileStore ??= { kv: new Map(), events: [], seq: 0 });

function load(): DB {
  if (st.db) return st.db;
  let db: DB = { conversations: {}, messages: {}, meta: {}, users: {}, subscriptions: {}, payments: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    db = {
      conversations: raw.conversations ?? {},
      messages: raw.messages ?? {},
      meta: raw.meta ?? {},
      users: raw.users ?? {},
      subscriptions: raw.subscriptions ?? {},
      payments: raw.payments ?? {},
    };
  } catch {
    /* first run */
  }
  st.db = db;
  // Event numbers carry on from the last run, so an open tab doesn't miss events after a restart.
  st.seq = Number(db.meta["events.seq"] ?? 0);
  return db;
}

function save() {
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    // A failed write (disk full, file locked by an editor or antivirus) must not crash the server
    // from inside a timer; the data stays in memory and the next change writes it again.
    try {
      const db = load();
      db.meta["events.seq"] = st.seq;
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, FILE);
    } catch (e) {
      console.error("[store-file] couldn't save data/db.json:", (e as Error).message);
    }
  }, 150);
}

/** Copies, so callers can't change stored objects without saving them (the Mongo driver behaves the same). */
const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

const LEASES = path.join(process.cwd(), "data", "leases");
type HeldLease = { owner: string; until: number };

/**
 * Read-modify-write of one lease file (data/leases/<name>.json) while holding a lock directory:
 * mkdir is atomic, also between processes. `decide` says whether the lease is ours and what to store
 * (an object to write, null to delete it, undefined to leave it).
 */
async function withLeaseFile(name: string, decide: (held: HeldLease | null) => { ok: boolean; write?: HeldLease | null }): Promise<boolean> {
  const file = path.join(LEASES, `${name.replace(/[^a-zA-Z0-9@._-]/g, "_")}.json`);
  const lock = `${file}.lock`;
  fs.mkdirSync(LEASES, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      // A copy that stopped while holding the lock leaves it behind: a few seconds old means stale.
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 5_000) {
          fs.rmdirSync(lock);
          continue;
        }
      } catch {
        continue; // removed meanwhile: try again
      }
      if (i >= 50) return false; // treated as busy; callers wait and retry
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  try {
    let held: HeldLease | null = null;
    try {
      held = JSON.parse(fs.readFileSync(file, "utf8")) as HeldLease;
    } catch {
      /* no lease */
    }
    const d = decide(held);
    if (d.ok && d.write === null) fs.rmSync(file, { force: true });
    else if (d.ok && d.write) {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(d.write));
      fs.renameSync(tmp, file);
    }
    return d.ok;
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch {
      /* already gone */
    }
  }
}

function kvLive(key: string) {
  const e = st.kv.get(key);
  if (e && e.until < Date.now()) {
    st.kv.delete(key);
    return undefined;
  }
  return e;
}

export const fileDriver: Driver = {
  async listConversations() {
    return copy(Object.values(load().conversations).sort((a, b) => b.lastAt - a.lastAt));
  },
  async getConversation(id) {
    return copy(load().conversations[id]);
  },
  async putConversation(c) {
    load().conversations[c.id] = copy(c);
    save();
    return c;
  },
  async updateConversation(id, change) {
    // Synchronous between reading and writing, so nothing else in this process can interleave.
    const db = load();
    const base = db.conversations[id] ?? (change.create ? { ...change.create, id } : undefined);
    if (!base) return undefined;
    const next = applyConversationChange(base, change);
    db.conversations[id] = copy(next);
    save();
    return copy(next);
  },
  async deleteConversation(id) {
    const db = load();
    delete db.conversations[id];
    delete db.messages[id];
    save();
  },

  async listMessages(conversationId, limit) {
    return copy((load().messages[conversationId] ?? []).slice(-limit));
  },
  async messagesSince(since) {
    return copy(Object.values(load().messages).flatMap((list) => list.filter((m) => m.at >= since)));
  },
  async addMessage(m) {
    const db = load();
    const list = (db.messages[m.conversationId] ??= []);
    if (m.externalId && list.some((x) => x.externalId === m.externalId)) return false;
    list.push(copy(m));
    list.sort((a, b) => a.at - b.at);
    if (list.length > MAX_MESSAGES_PER_CHAT) list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
    save();
    return true;
  },
  async updateMessage(conversationId, id, patch) {
    const m = load().messages[conversationId]?.find((x) => x.id === id);
    if (!m) return undefined;
    Object.assign(m, copy(patch));
    save();
    return copy(m);
  },

  async getMeta(key) {
    return load().meta[key];
  },
  async metaWithPrefix(prefix) {
    const out: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(load().meta)) if (k.startsWith(prefix)) out[k] = v;
    return out;
  },
  async setMeta(key, value) {
    load().meta[key] = value;
    save();
  },
  async deleteMeta(keyOrPrefix, prefix) {
    const meta = load().meta;
    for (const k of Object.keys(meta)) if (prefix ? k.startsWith(keyOrPrefix) : k === keyOrPrefix) delete meta[k];
    save();
  },

  async countUsers() {
    return Object.keys(load().users).length;
  },
  async getUser(id) {
    return copy(load().users[id]);
  },
  async findUserByEmail(email) {
    const e = email.trim().toLowerCase();
    return copy(Object.values(load().users).find((u) => u.email === e));
  },
  async listUsers() {
    return copy(Object.values(load().users).sort((a, b) => a.createdAt - b.createdAt));
  },
  async putUser(u) {
    load().users[u.id] = copy(u);
    save();
    return u;
  },
  async deleteUser(id) {
    delete load().users[id];
    save();
  },

  async getSubscription(userId) {
    return copy(load().subscriptions[userId]);
  },
  async listSubscriptions() {
    return copy(Object.values(load().subscriptions));
  },
  async addSubscriptionIfMissing(sub) {
    // Synchronous between the check and the write, so nothing else in this process can interleave.
    const db = load();
    if (!db.subscriptions[sub.userId]) {
      db.subscriptions[sub.userId] = copy(sub);
      save();
    }
    return copy(db.subscriptions[sub.userId]);
  },
  async putSubscription(sub) {
    load().subscriptions[sub.userId] = copy(sub);
    save();
  },
  async deleteSubscription(userId) {
    delete load().subscriptions[userId];
    save();
  },

  async getPayment(id) {
    return copy(load().payments[id]);
  },
  async putPayment(p) {
    load().payments[p.id] = copy(p);
    save();
  },
  async listPayments(limit, userId) {
    const all = Object.values(load().payments).filter((p) => !userId || p.userId === userId);
    return copy(all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit));
  },

  async kvGet<T>(key: string) {
    return copy(kvLive(key)?.value as T | undefined);
  },
  async kvSet(key, value, ttlMs) {
    st.kv.set(key, { value: copy(value), until: Date.now() + ttlMs });
  },
  async kvDel(key) {
    st.kv.delete(key);
  },
  async kvIncr(key, ttlMs) {
    const e = kvLive(key);
    if (!e) {
      st.kv.set(key, { value: 1, until: Date.now() + ttlMs });
      return 1;
    }
    e.value = Number(e.value) + 1;
    return e.value as number;
  },
  async kvSetIf(key, value, ttlMs, field, equals) {
    const e = kvLive(key);
    if (!e || (e.value as Record<string, unknown> | null)?.[field] !== equals) return false;
    st.kv.set(key, { value: copy(value), until: Date.now() + ttlMs });
    return true;
  },
  async kvDelIf(key, field, equals) {
    const e = kvLive(key);
    if (!e || (e.value as Record<string, unknown> | null)?.[field] !== equals) return false;
    st.kv.delete(key);
    return true;
  },
  // Leases are files, not memory: a web server (Passenger) may briefly run two copies of the app, e.g. while
  // restarting, and a Telegram login must never be used by both (Telegram ends it: AUTH_KEY_DUPLICATED).
  async tryLease(name, owner, ttlMs) {
    return withLeaseFile(name, (held) => {
      if (held && held.owner !== owner && held.until > Date.now()) return { ok: false };
      return { ok: true, write: { owner, until: Date.now() + ttlMs } };
    });
  },
  async releaseLease(name, owner) {
    await withLeaseFile(name, (held) => (held?.owner === owner ? { ok: true, write: null } : { ok: false }));
  },

  async appendEvent(event) {
    load();
    const seq = ++st.seq;
    st.events.push({ seq, at: Date.now(), event: copy(event) });
    if (st.events.length > MAX_EVENTS) st.events.splice(0, st.events.length - MAX_EVENTS);
    save(); // keeps events.seq
    return seq;
  },
  async eventsSince(since, limit) {
    load();
    const events = st.events.filter((e) => e.seq > since).slice(0, limit);
    return { events: copy(events), oldest: st.events[0]?.seq ?? st.seq + 1, latest: st.seq };
  },
};
