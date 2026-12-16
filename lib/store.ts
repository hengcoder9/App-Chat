import fs from "node:fs";
import path from "node:path";
import type { Conversation, Message, User } from "./types";

/**
 * Small JSON-file store. Good for one machine / one process.
 * Swap for Postgres, SQLite or MongoDB when you deploy to several instances.
 */
interface DB {
  conversations: Record<string, Conversation>;
  messages: Record<string, Message[]>;
  meta: Record<string, string | number>;
  users: Record<string, User>;
}

const FILE = path.join(process.cwd(), "data", "db.json");
const MAX_MESSAGES_PER_CHAT = 2000;

const g = globalThis as unknown as { __inboxDb?: DB; __inboxSaveTimer?: NodeJS.Timeout };

function load(): DB {
  if (g.__inboxDb) return g.__inboxDb;
  let db: DB = { conversations: {}, messages: {}, meta: {}, users: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    db = { conversations: raw.conversations ?? {}, messages: raw.messages ?? {}, meta: raw.meta ?? {}, users: raw.users ?? {} };
  } catch {
    /* first run */
  }
  g.__inboxDb = db;
  return db;
}

function save() {
  if (g.__inboxSaveTimer) clearTimeout(g.__inboxSaveTimer);
  g.__inboxSaveTimer = setTimeout(() => {
    const db = load();
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, FILE);
  }, 150);
}

export function listConversations(): Conversation[] {
  return Object.values(load().conversations).sort((a, b) => b.lastAt - a.lastAt);
}

export function getConversation(id: string): Conversation | undefined {
  return load().conversations[id];
}

export function putConversation(c: Conversation) {
  load().conversations[c.id] = c;
  save();
  return c;
}

export function deleteConversation(id: string) {
  const db = load();
  delete db.conversations[id];
  delete db.messages[id];
  save();
}

export function listMessages(conversationId: string, limit = 200): Message[] {
  const all = load().messages[conversationId] ?? [];
  return all.slice(-limit);
}

/** Adds a message; returns false if one with the same platform id is already stored. */
export function addMessage(m: Message): boolean {
  const db = load();
  const list = (db.messages[m.conversationId] ??= []);
  if (m.externalId && list.some((x) => x.externalId === m.externalId)) return false;
  list.push(m);
  list.sort((a, b) => a.at - b.at);
  if (list.length > MAX_MESSAGES_PER_CHAT) list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
  save();
  return true;
}

export function updateMessage(conversationId: string, id: string, patch: Partial<Message>): Message | undefined {
  const list = load().messages[conversationId];
  const m = list?.find((x) => x.id === id);
  if (!m) return undefined;
  Object.assign(m, patch);
  save();
  return m;
}

export function getMeta(key: string) {
  return load().meta[key];
}

export function setMeta(key: string, value: string | number) {
  load().meta[key] = value;
  save();
}

export function deleteMeta(keyOrPrefix: string, prefix = false) {
  const meta = load().meta;
  for (const k of Object.keys(meta)) if (prefix ? k.startsWith(keyOrPrefix) : k === keyOrPrefix) delete meta[k];
  save();
}

/* ---------- users ---------- */

export function countUsers() {
  return Object.keys(load().users).length;
}

export function getUser(id: string): User | undefined {
  return load().users[id];
}

export function findUserByEmail(email: string): User | undefined {
  const e = email.trim().toLowerCase();
  return Object.values(load().users).find((u) => u.email === e);
}

export function listUsers(): User[] {
  return Object.values(load().users).sort((a, b) => a.createdAt - b.createdAt);
}

export function deleteUser(id: string) {
  delete load().users[id];
  save();
}

export function putUser(u: User) {
  load().users[u.id] = u;
  save();
  return u;
}
