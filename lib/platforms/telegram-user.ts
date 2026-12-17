import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import QRCode from "qrcode";
import { Api, TelegramClient, errors, helpers, password as srp, sessions, utils } from "telegram";
import type { NewMessageEvent } from "telegram/events";
import type { LogLevel } from "telegram/extensions/Logger";
import { cfg, loadSettings } from "../config";
import { publish } from "../events";
import { ingest } from "../ingest";
import { LeaseBusyError, tryWithLease, withLease } from "../lock";
import { seal, unseal } from "../secure";
import { onShutdown, shuttingDown } from "../shutdown";
import {
  deleteConversation,
  deleteMeta,
  getConversation,
  getMeta,
  getUser,
  kvDel,
  kvGet,
  kvIncr,
  kvSet,
  listConversations,
  listMessages,
  metaWithPrefix,
  putConversation,
  releaseLease,
  setMeta,
  tryLease,
} from "../store";
import { avatarMissing, dropAvatar, storeAvatar, wantedAvatars } from "../tg-avatars";
import { ACCOUNTS_KEY, MAIN, accountOf, acctParam, storedAccount, tgConvId, tgKeys } from "../tg-accounts";
import type { Attachment, Conversation, CustomEmojiRange, PlatformStatus, TelegramAccount, TelegramLoginState, TgFolder } from "../types";
import { attachmentKind, MAX_UPLOAD_BYTES, type OutgoingFile } from "../uploads";
import { tr } from "../i18n";
import { platform } from "../i18n/platform";

/*
 * Your own Telegram account (MTProto, via GramJS): sign in with a QR code or phone number,
 * then every private chat, group and channel you're in shows up in the inbox.
 * Needs TELEGRAM_API_ID / TELEGRAM_API_HASH from https://my.telegram.org → API development tools.
 *
 * Built for serverless (many short-lived instances) as well as one PC:
 * - No connection stays open between requests. Each piece of work connects with the stored session,
 *   does its job and disconnects (withTelegram). Work running at the same time in one instance shares
 *   one connection.
 * - Only one instance in the whole deployment may use the account's key at a time (the shared lease
 *   "telegram"): Telegram kills a session it sees used from two places at once (AUTH_KEY_DUPLICATED).
 *   The lease is released only after every connection of the client is closed.
 * - New messages are fetched by syncTelegram, which open inboxes trigger while they poll for updates.
 * - On one machine (not Vercel) the connection is also kept open while inboxes are looked at ("live",
 *   see touchTelegramLive): new messages then arrive within a second, and the sync runs less often.
 * - Sign-in keeps its progress in the shared store, so each step can run on a different instance.
 * - Several accounts can be signed in (lib/tg-accounts.ts). Each has its own session, lease, sync state
 *   and chats; everything below takes the account id ("main" for the first one).
 *
 * Store keys of one account (tgKeys): session, me (display name), uid (Telegram user id), owner (app user
 * who connected it), error (why its session was dropped), syncLast / syncError, syncMark (kv throttle),
 * flood (kv: Telegram asked to wait until then), peer: (access keys), top: (newest imported message id
 * per chat), readPending: (reads Telegram wasn't told yet: "<newest id read>:<when>"), hist: (history loaded),
 * folders / foldersAt / muteDefaults (the account's chat folders, when they were last fetched, default mutes).
 */

const SYNC_EVERY = 20_000;
/** While live updates are on, the sync is only a safety net (unread counts, folders, photos, anything missed). */
const LIVE_SYNC_EVERY = 60_000;

/** Every account that may be signed in: "main" and the ones added after it. */
export async function listAccounts(): Promise<string[]> {
  let extra: string[] = [];
  try {
    const raw = await getMeta(ACCOUNTS_KEY);
    if (typeof raw === "string") extra = (JSON.parse(raw) as string[]).filter((a) => /^[a-f0-9]{8}$/.test(a));
  } catch {
    /* unreadable: just "main" */
  }
  return [MAIN, ...extra];
}

async function saveAccounts(ids: string[]) {
  const extra = [...new Set(ids.filter((a) => a !== MAIN))];
  if (extra.length) await setMeta(ACCOUNTS_KEY, JSON.stringify(extra));
  else await deleteMeta(ACCOUNTS_KEY);
}

/** Accounts with a stored session (signed in). */
export async function connectedAccounts(): Promise<string[]> {
  const all = await listAccounts();
  const has = await Promise.all(all.map((a) => hasSession(a)));
  return all.filter((_, i) => has[i]);
}

/*
 * Time limits. Every Telegram route's worst case is roughly:
 * this instance's previous connection closing (DESTROY_MS) + lease wait + CONNECT_MS + the work + DESTROY_MS.
 * Keep each route's maxDuration well above that.
 */
const LEASE_TTL = 60_000;
/** Renewed this often while connected, so a long upload never outlives its lease. */
const RENEW_EVERY = 15_000;
const CONNECT_MS = 20_000;
const DESTROY_MS = 8_000;

/** App user id of the person who connected an account (see lib/ownership.ts for older data without one). */
export const telegramOwner = async (acct: string) => (await getMeta(tgKeys(acct).owner)) as string | undefined;

// Loaded with Node's require so it is the same (unbundled) GramJS copy as "telegram" above;
// GramJS relies on instanceof checks, so two copies would break it.
const nodeRequire = createRequire(path.join(process.cwd(), "package.json"));
const { CustomFile } = nodeRequire("telegram/client/uploads") as typeof import("telegram/client/uploads");
const { NewMessage, Raw } = nodeRequire("telegram/events") as typeof import("telegram/events");
const { UpdateConnectionState } = nodeRequire("telegram/network") as typeof import("telegram/network");

const apiId = () => Number(cfg("TELEGRAM_API_ID") || 0);
const apiHash = () => cfg("TELEGRAM_API_HASH");
export const telegramUserAvailable = () => Boolean(apiId() && apiHash());

const NOT_CONNECTED = platform.tgNotConnected.en;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function newClient(session = "") {
  const client = new TelegramClient(new sessions.StringSession(session), apiId(), apiHash(), {
    connectionRetries: 3,
    // Longer flood waits are reported instead of slept through: a request can't wait minutes.
    floodSleepThreshold: 5,
    deviceModel: "Chating",
    systemVersion: "Web",
    appVersion: "1.0",
  });
  client.setLogLevel("error" as LogLevel);
  capEntityRows(client);
  return guardClient(client);
}

/** Entity rows the session keeps before starting over (see capEntityRows). */
const MAX_ENTITY_ROWS = 5_000;

/**
 * GramJS's memory session adds a row (a new array, never de-duplicated) for every user and chat in every
 * request result and pushed update. A live connection lasts hours, so the rows would grow without limit.
 * Nothing here reads them for long (peers are saved in the store, and _entityCache is keyed by id), so
 * past the cap they start over.
 */
function capEntityRows(client: TelegramClient) {
  const s = client.session as unknown as { _entities?: Set<unknown>; processEntities?: (tlo: unknown) => void };
  const processEntities = s.processEntities?.bind(s);
  if (!processEntities || !(s._entities instanceof Set)) return;
  s.processEntities = (tlo) => {
    if (s._entities && s._entities.size > MAX_ENTITY_ROWS) s._entities.clear();
    processEntities(tlo);
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(tr("en", platform.tgTimedOut, { what }))), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/* ---------- GramJS guards ---------- */

/*
 * GramJS 2.26 internals this file relies on (checked against node_modules/telegram 2.26.22):
 * - Uploads and downloads borrow extra connections ("exported senders") through getSender(dcId),
 *   even for the account's own data center, where that extra connection uses the account's main key.
 * - disconnect() reads _exportedSenderPromises / _exportedSenderReleaseTimeouts with Object.values,
 *   but they are Maps, so it closes none of those connections and leaves their 30 s release timers
 *   running (which may even reconnect them). destroyQuietly closes them itself.
 * - _borrowExportedSender retries a failed borrow at once and forever (no pause), which starves the
 *   whole process when a data center can't be found.
 */

interface GramSender {
  connect: (...args: unknown[]) => Promise<boolean>;
  disconnect: () => Promise<void>;
  isConnected: () => boolean;
  __guarded?: boolean;
}
interface GramInternals {
  session: { dcId: number };
  _sender?: GramSender;
  _destroyed: boolean;
  _exportedSenderPromises: Map<number, Promise<GramSender | undefined>>;
  _exportedSenderReleaseTimeouts: Map<number, NodeJS.Timeout>;
  _borrowExportedSender: (dcId: number, shouldReconnect?: boolean, existing?: GramSender) => Promise<GramSender>;
  _createExportedSender: (dcId: number) => GramSender;
  _switchDC: (dcId: number) => Promise<void>;
  getSender: (dcId?: number) => Promise<GramSender | undefined>;
  connect: () => Promise<boolean>;
  /** Set by destroyQuietly: from then on nothing may connect again. */
  __closed?: boolean;
}

const CLOSED = platform.tgClosed.en;
/** Telegram's data centers are 1-5; anything else would make GramJS loop forever. */
export const validDc = (dc: unknown): dc is number => Number.isInteger(dc) && (dc as number) >= 1 && (dc as number) <= 5;

/** A rejected promise that doesn't count as unhandled when GramJS calls without waiting (its timers). */
function rejected<T>(e: Error): Promise<T> {
  const p = Promise.reject(e);
  p.catch(() => {});
  return p;
}

/** Makes a client safe to close for good (see above). Applied by newClient to every client. */
function guardClient(client: TelegramClient): TelegramClient {
  const c = client as unknown as GramInternals;

  // Once closed, a connection GramJS tries to (re)open never starts: its reconnect loops just stop
  // here. One that was already connecting when we closed is dropped as soon as it's up.
  const guardSender = (s: GramSender | undefined) => {
    if (!s || s.__guarded) return s;
    s.__guarded = true;
    const connect = s.connect.bind(s);
    s.connect = async (...args: unknown[]) => {
      if (c.__closed) return new Promise<boolean>(() => {});
      const ok = await connect(...args);
      if (c.__closed) await s.disconnect().catch(() => {});
      return ok;
    };
    return s;
  };

  const connect = c.connect.bind(c);
  c.connect = async () => {
    if (c.__closed) throw new Error(CLOSED);
    const ok = await connect();
    guardSender(c._sender);
    if (c.__closed) {
      await c._sender?.disconnect().catch(() => {});
      throw new Error(CLOSED);
    }
    return ok;
  };

  const switchDC = c._switchDC.bind(c);
  c._switchDC = (dcId) => (c.__closed ? rejected(new Error(CLOSED)) : switchDC(dcId));

  const createSender = c._createExportedSender.bind(c);
  c._createExportedSender = (dcId) => guardSender(createSender(dcId))!;

  const getSender = c.getSender.bind(c);
  c.getSender = (dcId) => {
    if (c.__closed) return rejected(new Error(CLOSED));
    // Our own data center: use the main connection. GramJS would open a second one with the same key.
    if (!dcId || dcId === c.session.dcId) return Promise.resolve(c._sender);
    if (!validDc(dcId)) return rejected(new Error(tr("en", platform.tgNoDc, { dc: dcId })));
    return getSender(dcId);
  };

  const borrow = c._borrowExportedSender.bind(c);
  const failures = new Map<number, number>();
  c._borrowExportedSender = (dcId, shouldReconnect, existing) => {
    const p = (async () => {
      if (c.__closed) throw new Error(CLOSED);
      if (!validDc(dcId)) throw new Error(tr("en", platform.tgNoDc, { dc: dcId }));
      if (shouldReconnect && !existing) {
        // GramJS's retry after a failed borrow: pause (so timers and I/O still run) and give up after a few.
        const n = (failures.get(dcId) ?? 0) + 1;
        failures.set(dcId, n);
        if (n > 3) {
          failures.delete(dcId);
          throw new Error(tr("en", platform.tgCantReachDc, { dc: dcId }));
        }
        await sleep(1000);
        if (c.__closed) throw new Error(CLOSED);
      }
      const sender = await borrow(dcId, shouldReconnect, existing);
      failures.delete(dcId);
      return sender;
    })();
    p.catch(() => {});
    return p;
  };
  return client;
}

/**
 * Closes the client and every extra connection it opened, so nothing uses the key after this.
 * Returns false if that didn't finish within DESTROY_MS (the caller then must not release the lease).
 * destroy (not disconnect): it also stops GramJS's ping loop, which would otherwise keep the connection alive.
 */
async function destroyQuietly(client: TelegramClient): Promise<boolean> {
  const c = client as unknown as GramInternals;
  c.__closed = true;
  const clearTimers = () => {
    for (const t of c._exportedSenderReleaseTimeouts.values()) clearTimeout(t);
    c._exportedSenderReleaseTimeouts.clear();
  };
  const work = (async () => {
    // A borrow that was under way may add another sender or timer while we close the first ones: repeat.
    for (let round = 0; round < 3; round++) {
      clearTimers();
      const pending = [...c._exportedSenderPromises.values()];
      c._exportedSenderPromises.clear();
      if (!pending.length) break;
      await Promise.allSettled(pending.map((p) => Promise.resolve(p).then((s) => s?.disconnect())));
    }
    await client.destroy();
    clearTimers();
  })();
  return withTimeout(work, DESTROY_MS, "Disconnecting").then(
    () => true,
    () => false,
  );
}

/* ---------- errors ---------- */

const FRIENDLY: Record<string, string> = {
  PHONE_NUMBER_INVALID: platform.tgPhoneInvalid.en,
  PHONE_NUMBER_BANNED: platform.tgPhoneBanned.en,
  PHONE_NUMBER_UNOCCUPIED: platform.tgPhoneUnoccupied.en,
  PHONE_CODE_INVALID: platform.tgCodeInvalid.en,
  PHONE_CODE_EMPTY: platform.tgCodeEmpty.en,
  PHONE_CODE_EXPIRED: platform.tgCodeExpired.en,
  PASSWORD_HASH_INVALID: platform.tgPasswordInvalid.en,
  AUTH_TOKEN_EXPIRED: platform.tgQrExpired.en,
  API_ID_INVALID: platform.tgApiIdInvalid.en,
  AUTH_USER_CANCEL: platform.tgCancelled.en,
};
const RETRY = new Set(["PHONE_CODE_INVALID", "PHONE_CODE_EMPTY", "PASSWORD_HASH_INVALID"]);
/** Telegram answers that mean the stored session is dead for good: sign in again. */
const DEAD = new Set(["AUTH_KEY_UNREGISTERED", "AUTH_KEY_INVALID", "AUTH_KEY_DUPLICATED", "SESSION_REVOKED", "SESSION_EXPIRED", "USER_DEACTIVATED", "USER_DEACTIVATED_BAN"]);

function errCode(err: unknown) {
  const e = err as { errorMessage?: string; message?: string };
  return e?.errorMessage ?? e?.message ?? String(err);
}
/** errCode, plus where it happened when it isn't a Telegram error (those have a code; anything else is a bug here). */
function errWhere(err: unknown) {
  if ((err as { errorMessage?: string })?.errorMessage) return errCode(err);
  return `${errCode(err)}\n${(err as Error)?.stack?.split("\n").slice(1, 7).join("\n") ?? ""}`;
}
function floodSeconds(err: unknown): number | null {
  if (err instanceof errors.FloodWaitError || errCode(err).startsWith("FLOOD_")) return Number((err as { seconds?: number }).seconds ?? 0) || null;
  return null;
}
function friendly(err: unknown) {
  const s = floodSeconds(err);
  if (s != null) return s > 90 ? tr("en", platform.tgWaitMin, { n: Math.ceil(s / 60) }) : tr("en", platform.tgWaitSec, { n: s });
  const code = errCode(err);
  return FRIENDLY[code] ?? code;
}

/** Thrown when another instance is using the Telegram account and didn't finish in time. */
export class TelegramBusyError extends LeaseBusyError {
  constructor(message: string = platform.tgBusy.en) {
    super("telegram");
    this.name = "TelegramBusyError";
    this.message = message;
  }
}

/** Remembers a flood wait (so syncs pause) and drops a session Telegram says is dead. Never throws. */
async function noteError(err: unknown, acct: string, sealed: string | undefined) {
  const K = tgKeys(acct);
  try {
    const flood = floodSeconds(err);
    if (flood) {
      await kvSet(K.flood, Date.now() + flood * 1000, flood * 1000);
      return;
    }
    const code = errCode(err);
    if (!DEAD.has(code)) return;
    // Only if it's still the session that failed: a new sign-in may have replaced it meanwhile.
    if (!sealed || (await getMeta(K.session)) !== sealed) return;
    await deleteMeta(K.session);
    await setMeta(
      K.error,
      code === "AUTH_KEY_DUPLICATED"
        ? platform.tgSessionDuplicated.en
        : platform.tgSessionEnded.en,
    );
    console.error("[telegram account] session ended by Telegram:", code);
    await publish({ type: "reset" });
  } catch (e) {
    console.error("[telegram account] couldn't record an error:", (e as Error).message);
  }
}

/* ---------- connection ---------- */

/** What a piece of work gets besides the client. */
interface Ctx {
  /** The account this connection is signed in as. */
  acct: string;
  /** The sealed session the connection uses. */
  sealed?: string;
  /** Set once the caller stopped waiting (time limit, or the lease was lost): long work should stop. */
  aborted: boolean;
}

interface Shared {
  users: number;
  /** The sealed session it connected with. */
  sealed?: string;
  ready: Promise<TelegramClient>;
  /** Rejects if the lease is lost while connected (the client is then closed at once). */
  lost: Promise<never>;
  close: () => void;
  closed: Promise<void>;
}
/** Per account: this instance's open connection, the closing of its previous one, and sync throttles. */
const G = globalThis as unknown as {
  __tgSharedBy?: Record<string, Shared | undefined>;
  __tgClosingBy?: Record<string, Promise<void> | undefined>;
  __tgSyncingBy?: Record<string, boolean | undefined>;
  __tgSyncTriedBy?: Record<string, number | undefined>;
  /** Live updates (one machine only): each account's holder, when a failed one may be retried, the last visible poll. */
  __tgLiveBy?: Record<string, Live | undefined>;
  __tgLiveRetryBy?: Record<string, number | undefined>;
  __tgLiveTouchedAt?: number;
  __tgLiveArmedAt?: number;
};
const sharedBy = (G.__tgSharedBy ??= {});
const closingBy = (G.__tgClosingBy ??= {});
const syncingBy = (G.__tgSyncingBy ??= {});
const syncTriedBy = (G.__tgSyncTriedBy ??= {});
const liveBy = (G.__tgLiveBy ??= {});
const liveRetryBy = (G.__tgLiveRetryBy ??= {});

/** Waits up to waitMs for an account's lease; throws LeaseBusyError if another instance keeps it. */
async function takeLease(lease: string, owner: string, waitMs: number) {
  const deadline = Date.now() + waitMs;
  while (!(await tryLease(lease, owner, LEASE_TTL))) {
    if (Date.now() >= deadline) throw new LeaseBusyError(lease);
    await sleep(400 + Math.random() * 400);
  }
}

/**
 * Takes the lease, connects, and keeps the client until close() is called; then disconnects and releases.
 * If the lease can't be renewed (another instance took it, or the store is unreachable for a while),
 * the client is closed at once and its users get an error.
 * The lease is released only once the client and all its connections are closed; if closing doesn't
 * finish in time, the lease is left to run out instead, so no other instance connects meanwhile.
 */
function openShared(acct: string, waitMs: number): Shared {
  const K = tgKeys(acct);
  let close!: () => void;
  const closeSignal = new Promise<void>((r) => (close = r));
  let markReady!: (c: TelegramClient) => void;
  let fail!: (e: unknown) => void;
  const ready = new Promise<TelegramClient>((res, rej) => {
    markReady = res;
    fail = rej;
  });
  ready.catch(() => {}); // the users see it; don't report it as unhandled
  let markLost!: (e: Error) => void;
  const lost = new Promise<never>((_, rej) => (markLost = rej));
  lost.catch(() => {});
  const s: Shared = { users: 0, ready, lost, close, closed: Promise.resolve() };
  // This instance's previous client must be fully gone before a new one uses the key.
  const previous = closingBy[acct];
  // A unique owner: each connection takes the lease for itself, even within this instance.
  const owner = randomUUID();
  s.closed = (async () => {
    await previous;
    await takeLease(K.lease, owner, waitMs);
    let held = true;
    let renewedAt = Date.now();
    const lose = (why: string) => {
      if (!held) return;
      held = false;
      console.error("[telegram account] lost the Telegram lease:", why);
      markLost(new Error(platform.tgLost.en));
      close();
    };
    const renew = setInterval(() => {
      // The process was stalled (paused, swapped out) past the lease time: another instance may have
      // taken it meanwhile, so stop using the key even if the lease happens to be free again.
      if (Date.now() - renewedAt >= LEASE_TTL) return lose("not renewed in time");
      tryLease(K.lease, owner, LEASE_TTL).then(
        (ok) => {
          if (ok) renewedAt = Date.now();
          else lose("another instance took it");
        },
        () => {
          if (Date.now() - renewedAt > LEASE_TTL / 2) lose("couldn't renew it");
        },
      );
    }, RENEW_EVERY);
    let clean = true;
    try {
      const sealed = (await getMeta(K.session)) as string | undefined;
      const session = unseal(sealed);
      if (!session) throw new Error(NOT_CONNECTED);
      s.sealed = sealed;
      const client = newClient(session);
      // A connect that's still running when we give up may finish later: then the lease must not be released early.
      let settled = false;
      try {
        const connecting = client.connect().finally(() => (settled = true));
        if (!(await withTimeout(connecting, CONNECT_MS, "Connecting to Telegram"))) throw new Error(platform.tgCantReach.en);
        markReady(client);
        await closeSignal;
      } finally {
        // Disconnected before the lease is released, so the next holder never overlaps with us.
        clean = (await destroyQuietly(client)) && settled;
      }
    } finally {
      clearInterval(renew);
      if (!clean) console.error("[telegram account] the connection didn't close in time; leaving the lease to run out");
      else if (held) await releaseLease(K.lease, owner).catch(() => {});
    }
  })().catch((e) => {
    if (sharedBy[acct] === s) sharedBy[acct] = undefined;
    fail(e);
  });
  return s;
}

/**
 * Runs fn with a connected client. Waits up to waitMs for another instance to finish with the account
 * (then throws TelegramBusyError); fn is cut off after timeoutMs (ctx.aborted is then set, and the client
 * is closed for good before the lease goes). The connection is closed as soon as the last user in this
 * instance is done.
 */
async function withTelegram<T>(
  acct: string,
  fn: (client: TelegramClient, ctx: Ctx) => Promise<T>,
  { waitMs = 15_000, timeoutMs = 30_000, what = "Telegram" }: { waitMs?: number; timeoutMs?: number; what?: string } = {},
): Promise<T> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    let s = sharedBy[acct];
    if (!s) {
      // Stopping: the connections are being closed and their leases released; don't open another.
      if (shuttingDown()) throw new Error(platform.tgRestarting.en);
      s = sharedBy[acct] = openShared(acct, Math.max(0, deadline - Date.now()));
      closingBy[acct] = s.closed;
    }
    s.users++;
    const ctx: Ctx = { acct, aborted: false };
    try {
      const client = await s.ready;
      ctx.sealed = s.sealed;
      // `lost` may be missing on a connection opened by an older version of this file (hot reload).
      return await withTimeout(Promise.race([fn(client, ctx), s.lost ?? new Promise<never>(() => {})]), timeoutMs, what);
    } catch (e) {
      if (e instanceof LeaseBusyError && !(e instanceof TelegramBusyError)) {
        // We may have joined a connection that waited less than we're willing to: try once more on our own time.
        if (Date.now() < deadline) continue;
        throw new TelegramBusyError();
      }
      await noteError(e, acct, s.sealed);
      throw e;
    } finally {
      ctx.aborted = true;
      if (--s.users === 0) {
        if (sharedBy[acct] === s) sharedBy[acct] = undefined;
        s.close();
        await s.closed;
      }
    }
  }
}

const hasSession = async (acct: string) => Boolean(await getMeta(tgKeys(acct).session));

/* ---------- peers ---------- */

/*
 * Telegram needs an access hash (a per-account key) to send to a user or channel, not just its id.
 * A fresh connection knows none of them, so we save them (they're not secret on their own) as chats are seen.
 */

type Known = Record<string, string | number>;

/** Saves a chat's access key. `known`: the saved keys, already loaded (a sync passes them to save lookups). */
async function rememberPeer(acct: string, peerId: string, e: unknown, known?: Known) {
  // A "min" copy (inside an update) carries an access hash that only works in that update: keep the saved one.
  if ((e as { min?: boolean } | undefined)?.min) return;
  const PEER = tgKeys(acct).peer;
  let v: string | undefined;
  if (e instanceof Api.User && e.accessHash) v = `user:${e.id}:${e.accessHash}`;
  else if (e instanceof Api.Channel && e.accessHash) v = `channel:${e.id}:${e.accessHash}`;
  else if (e instanceof Api.Chat) v = `chat:${e.id}`;
  if (!v) return;
  const current = known ? known[PEER + peerId] : await getMeta(PEER + peerId);
  if (current === v) return;
  await setMeta(PEER + peerId, v);
  if (known) known[PEER + peerId] = v;
}

async function savedPeer(acct: string, peerId: string): Promise<Api.TypeInputPeer | null> {
  const v = (await getMeta(tgKeys(acct).peer + peerId)) as string | undefined;
  if (!v) return null;
  const [type, id, hash] = v.split(":");
  const big = helpers.returnBigInt;
  if (type === "user") return new Api.InputPeerUser({ userId: big(id), accessHash: big(hash) });
  if (type === "channel") return new Api.InputPeerChannel({ channelId: big(id), accessHash: big(hash) });
  if (type === "chat") return new Api.InputPeerChat({ chatId: big(id) });
  return null;
}

/** Turns a chat id into something Telegram accepts: saved key → this connection's cache → one wider dialog pass. */
async function resolvePeer(client: TelegramClient, acct: string, peerId: string): Promise<Api.TypeInputPeer> {
  const saved = await savedPeer(acct, peerId);
  if (saved) return saved;
  const cached = client._entityCache.get(peerId) as Api.TypeInputPeer | undefined;
  if (cached) return cached;
  // Last resort: load more chats (this also saves their keys).
  const known = await metaWithPrefix(tgKeys(acct).peer);
  for (const d of await client.getDialogs({ limit: 200 })) if (d.id && d.entity) await rememberPeer(acct, d.id.toString(), d.entity, known);
  const again = await savedPeer(acct, peerId);
  if (again) return again;
  throw new Error(platform.tgCantMessage.en);
}

/* ---------- chat names and photos ---------- */

function entityInfo(e: unknown): { title: string; subtitle: string; group: boolean } {
  if (e instanceof Api.User) {
    if (e.self) return { title: "Saved Messages", subtitle: "Your cloud chat", group: false };
    const name = [e.firstName, e.lastName].filter(Boolean).join(" ").trim();
    return { title: name || (e.username ? `@${e.username}` : e.phone ? `+${e.phone}` : "Deleted account"), subtitle: e.bot ? "Bot" : e.username ? `@${e.username}` : "Private chat", group: false };
  }
  if (e instanceof Api.Channel) return { title: e.title, subtitle: e.broadcast ? "Channel" : "Group", group: !e.broadcast };
  if (e instanceof Api.Chat) return { title: e.title, subtitle: "Group", group: true };
  return { title: "Telegram chat", subtitle: "", group: false };
}

/** The chat's current photo (id + the data center it lives on), or null when it has none. */
function chatPhoto(entity: unknown): { id: string; dc: number } | null {
  if (entity instanceof Api.User && entity.self) return null; // "Saved Messages" keeps its own look
  const p = (entity as { photo?: unknown } | undefined)?.photo;
  if ((p instanceof Api.UserProfilePhoto || p instanceof Api.ChatPhoto) && validDc(p.dcId)) return { id: p.photoId.toString(), dc: p.dcId };
  return null;
}

/**
 * Whether an entity's photo field can be believed. Unknown or forbidden chats can't, and neither can
 * "min" entities (partial copies inside updates): Telegram says not to use their photo unless apply_min_photo is set.
 */
function photoTrusted(entity: unknown): boolean {
  if (entity instanceof Api.Chat) return true;
  if (entity instanceof Api.User) return !entity.min || Boolean(entity.applyMinPhoto);
  if (entity instanceof Api.Channel) return !entity.min;
  return false;
}

/** URL of a chat's photo. The photo id is part of it, so a new photo gets a new URL (and browsers can cache forever). */
function photoUrl(acct: string, peerId: string, entity: unknown): string | undefined {
  const p = photoTrusted(entity) ? chatPhoto(entity) : null;
  return p ? `/api/telegram/avatar?peer=${encodeURIComponent(peerId)}&photo=${p.id}&dc=${p.dc}${acctParam(acct)}` : undefined;
}

const photoIdOf = (url?: string) => /[?&]photo=(\d+)/.exec(url ?? "")?.[1];

/* ---------- chat folders ---------- */

/** What chat folders match on: the chat's kind and contact flag (from its entity), muted / archived / marked unread (from its dialog). */
type ChatAttrs = Pick<Conversation, "tgKind" | "tgContact" | "tgMuted" | "tgArchived" | "tgUnreadMark">;
/** Muted / archived / marked unread, known only from the dialog list (the sync passes them on). */
type DialogState = Pick<ChatAttrs, "tgMuted" | "tgArchived" | "tgUnreadMark">;
/** The account's default "muted until" (unix seconds) for each kind of chat, as set in Telegram's notification settings. */
type MuteDefaults = { users?: number; chats?: number; broadcasts?: number };

/** Kind of chat and contact flag from its entity; nothing for an unknown one. */
function chatKind(e: unknown): Pick<ChatAttrs, "tgKind" | "tgContact"> {
  if (e instanceof Api.User) {
    if (e.bot) return { tgKind: "bot", tgContact: false };
    // A "min" copy (inside an update) doesn't carry the contact flag: leave it as stored.
    return e.min ? { tgKind: "user" } : { tgKind: "user", tgContact: Boolean(e.contact) };
  }
  if (e instanceof Api.Chat || e instanceof Api.ChatForbidden) return { tgKind: "group" };
  if (e instanceof Api.Channel || e instanceof Api.ChannelForbidden) return { tgKind: e.broadcast ? "channel" : "group" };
  return {};
}

/** A person's username and phone number, kept for the chat header's call menu. */
type CallInfo = Pick<Conversation, "tgUsername" | "tgPhone" | "tgNoCall">;

/** Telegram's service notifications account ("Telegram", login codes): a person in name only, it can't be called. */
const TG_SERVICE_USER_ID = "777000";

/**
 * Username and phone number of a chat with a person, as Telegram shares them (each missing if not shared).
 * Bots, your own Saved Messages, groups and channels get none (so stored ones are cleared); deleted accounts and
 * Telegram's service account get only tgNoCall, so the call menu doesn't offer to open them in Telegram.
 * Null (leave as stored) for an unknown entity or a "min" copy, which is partial like for the contact flag.
 */
function callInfo(e: unknown): CallInfo | null {
  if (e instanceof Api.User) {
    if (e.min) return null;
    if (e.bot || e.self) return {};
    // A deleted account or Telegram's service account: no username or phone, and nobody to call in Telegram either.
    if (e.deleted || e.id?.toString() === TG_SERVICE_USER_ID) return { tgNoCall: true };
    // Several usernames (collectible ones): the main one, else the first active one.
    const username = e.username || e.usernames?.find((u) => u instanceof Api.Username && u.active)?.username;
    const phone = e.phone?.replace(/\D/g, "");
    return { tgUsername: username || undefined, tgPhone: phone || undefined };
  }
  if (e instanceof Api.Chat || e instanceof Api.ChatForbidden || e instanceof Api.Channel || e instanceof Api.ChannelForbidden) return {};
  return null;
}

/** Muted / archived / marked unread as Telegram shows them for a chat of the dialog list. */
function dialogState(d: { entity?: unknown; archived?: boolean; folderId?: number; dialog?: Api.Dialog }, defaults: MuteDefaults): DialogState {
  const kind = chatKind(d.entity).tgKind;
  const scope = kind === "user" || kind === "bot" ? "users" : kind === "group" ? "chats" : kind === "channel" ? "broadcasts" : undefined;
  // No mute of its own (the field is left out, not 0): the chat follows the account's default for its kind.
  const muteUntil = d.dialog?.notifySettings?.muteUntil ?? (scope ? defaults[scope] : undefined) ?? 0;
  return {
    tgMuted: muteUntil > Date.now() / 1000,
    tgArchived: Boolean(d.archived || d.folderId === 1),
    tgUnreadMark: Boolean(d.dialog?.unreadMark),
  };
}

function parseMuteDefaults(raw: unknown): MuteDefaults {
  try {
    return typeof raw === "string" ? (JSON.parse(raw) as MuteDefaults) : {};
  } catch {
    return {};
  }
}

/** Folders are fetched at most this often, or again after this when the last try failed and none is stored. */
const FOLDERS_EVERY = 5 * 60_000;
const FOLDERS_RETRY = 60_000;

/** A folder's peer as a chat id (Conversation.externalId); "self" is Saved Messages, i.e. your own user id. */
function folderPeer(p: Api.TypeInputPeer, self: string | undefined): string | undefined {
  if (p instanceof Api.InputPeerSelf) return self;
  try {
    return utils.getPeerId(p);
  } catch {
    return undefined;
  }
}

function toFolder(f: Api.TypeDialogFilter, self: string | undefined): TgFolder | null {
  // DialogFilterDefault is Telegram's own "All chats": the inbox shows that anyway.
  if (!(f instanceof Api.DialogFilter || f instanceof Api.DialogFilterChatlist)) return null;
  const peers = (list: Api.TypeInputPeer[] | undefined) => (list ?? []).map((p) => folderPeer(p, self)).filter((p): p is string => Boolean(p));
  const t = f.title as Api.TypeTextWithEntities | string | undefined;
  const base = { id: f.id, title: (typeof t === "string" ? t : t?.text) || "Folder", emoticon: f.emoticon || undefined, pinned: peers(f.pinnedPeers), include: peers(f.includePeers) };
  // A shared folder (chat list) holds only the chats put in it.
  if (f instanceof Api.DialogFilterChatlist) return { ...base, exclude: [] };
  return {
    ...base,
    exclude: peers(f.excludePeers),
    contacts: f.contacts || undefined,
    nonContacts: f.nonContacts || undefined,
    groups: f.groups || undefined,
    broadcasts: f.broadcasts || undefined,
    bots: f.bots || undefined,
    excludeMuted: f.excludeMuted || undefined,
    excludeRead: f.excludeRead || undefined,
    excludeArchived: f.excludeArchived || undefined,
  };
}

/**
 * Stores the account's chat folders (for the inbox's folder chips) and its default mutes, at most every few
 * minutes. `self`: the account's own user id (for Saved Messages in a folder).
 * A failure keeps the stored values and never fails the sync, except a flood wait, which stops it like elsewhere.
 */
async function syncFolders(client: TelegramClient, acct: string, self: string | undefined) {
  const K = tgKeys(acct);
  // Only the stamp is read on most syncs; negative means the last try failed with no list stored.
  const at = Number((await getMeta(K.foldersAt)) ?? 0) || 0;
  if (at && Date.now() - Math.abs(at) < (at < 0 ? FOLDERS_RETRY : FOLDERS_EVERY)) return;
  const [stored, oldMute] = await Promise.all([getMeta(K.folders), getMeta(K.muteDefaults)]);
  // Stamped before asking, so a flood wait or a crash doesn't make every sync ask again.
  await setMeta(K.foldersAt, stored == null ? -Date.now() : Date.now());
  try {
    const res = await client.invoke(new Api.messages.GetDialogFilters());
    const folders = (res.filters ?? []).map((f) => toFolder(f, self)).filter((f): f is TgFolder => f != null);
    const json = JSON.stringify(folders);
    if (json !== stored) await setMeta(K.folders, json);
    if (stored == null) await setMeta(K.foldersAt, Date.now());
  } catch (e) {
    if (floodSeconds(e)) throw e;
    console.error(`[telegram account ${acct}] chat folders not available:`, errCode(e));
  }
  try {
    // A chat without a mute of its own follows these (Settings > Notifications), and so does "Exclude muted".
    const mute: MuteDefaults = {};
    const scopes = { users: new Api.InputNotifyUsers(), chats: new Api.InputNotifyChats(), broadcasts: new Api.InputNotifyBroadcasts() };
    for (const [k, peer] of Object.entries(scopes) as [keyof MuteDefaults, Api.TypeInputNotifyPeer][]) {
      const s = await client.invoke(new Api.account.GetNotifySettings({ peer }));
      mute[k] = s.muteUntil ?? 0;
    }
    const json = JSON.stringify(mute);
    if (json !== oldMute) await setMeta(K.muteDefaults, json);
  } catch (e) {
    if (floodSeconds(e)) throw e;
    console.error(`[telegram account ${acct}] default mutes not available:`, errCode(e));
  }
}

/** Every connected account's chat folders, as last fetched by the sync (an account not fetched yet has none). */
export async function telegramFolders(): Promise<Record<string, TgFolder[]>> {
  await loadSettings();
  if (!telegramUserAvailable()) return {};
  const out: Record<string, TgFolder[]> = {};
  for (const acct of await connectedAccounts()) {
    let list: TgFolder[] = [];
    try {
      const raw = await getMeta(tgKeys(acct).folders);
      if (typeof raw === "string") list = JSON.parse(raw) as TgFolder[];
    } catch {
      /* unreadable: none until the next fetch */
    }
    out[acct] = list;
  }
  return out;
}

/**
 * Brings a stored chat's name (if it was a placeholder), photo and folder attributes in line with Telegram.
 * `state`: muted / archived from the dialog list, when known. Returns what changed.
 */
function reconcile(acct: string, conv: Conversation, peerId: string, entity: unknown, state?: DialogState): { changed: boolean; oldPhoto?: string } {
  let changed = false;
  let oldPhoto: string | undefined;
  const attrs: ChatAttrs = { ...chatKind(entity), ...state };
  for (const k of Object.keys(attrs) as (keyof ChatAttrs)[]) {
    const v = attrs[k];
    if (v !== undefined && conv[k] !== v) {
      (conv as Record<keyof ChatAttrs, unknown>)[k] = v;
      changed = true;
    }
  }
  const call = callInfo(entity);
  if (call) {
    for (const k of ["tgUsername", "tgPhone", "tgNoCall"] as const) {
      const v = call[k];
      if (conv[k] === v) continue;
      // Gone from Telegram: removed from the chat (the store replaces the whole document).
      if (v === undefined) delete conv[k];
      else (conv as Record<keyof CallInfo, unknown>)[k] = v;
      changed = true;
    }
  }
  if (entity && (conv.title === "Telegram chat" || !conv.subtitle)) {
    const info = entityInfo(entity);
    if (info.title !== "Telegram chat" && (conv.title !== info.title || conv.subtitle !== info.subtitle)) {
      Object.assign(conv, { title: info.title, subtitle: info.subtitle });
      changed = true;
    }
  }
  if (photoTrusted(entity)) {
    const url = photoUrl(acct, peerId, entity);
    if (conv.avatarUrl !== url) {
      oldPhoto = photoIdOf(conv.avatarUrl);
      conv.avatarUrl = url;
      changed = true;
    }
  }
  return { changed, oldPhoto };
}

/**
 * Applies name/photo/folder attribute/unread changes to a stored chat and tells open inboxes.
 * `hint`: a copy read earlier; when it shows nothing would change, the chat isn't read again.
 * `state`: muted / archived from the dialog list (the sync knows them; other callers don't).
 */
async function refreshConversation(acct: string, peerId: string, entity: unknown, unread?: number, hint?: Conversation, state?: DialogState) {
  const id = tgConvId(acct, peerId);
  if (hint) {
    const probe = { ...hint };
    if (!reconcile(acct, probe, peerId, entity, state).changed && (unread == null || probe.unread === unread)) return;
  }
  // Read it fresh: a message may have arrived since the hint was read.
  const conv = await getConversation(id);
  if (!conv) return;
  const { changed, oldPhoto } = reconcile(acct, conv, peerId, entity, state);
  const unreadChanged = unread != null && conv.unread !== unread;
  if (unreadChanged) conv.unread = unread;
  if (!changed && !unreadChanged) return;
  await putConversation(conv);
  await publish({ type: "conversation", conversation: conv });
  if (oldPhoto && oldPhoto !== photoIdOf(conv.avatarUrl)) await dropAvatar(acct, peerId, oldPhoto).catch(() => {});
}

/* ---------- messages ---------- */

export const telegramMediaUrl = (acct: string, peerId: string, msgId: number | string) => `/api/telegram/media?peer=${encodeURIComponent(peerId)}&id=${msgId}${acctParam(acct)}`;

/**
 * Seconds of a voice message, audio or video. Read from the document's attributes:
 * GramJS's own file.duration throws ("Right-hand side of 'instanceof' is not callable").
 */
function durationOf(msg: Api.Message): number | undefined {
  const doc = msg.document;
  if (!(doc instanceof Api.Document)) return undefined;
  for (const attr of doc.attributes) {
    if ((attr instanceof Api.DocumentAttributeAudio || attr instanceof Api.DocumentAttributeVideo) && attr.duration > 0) return attr.duration;
  }
  return undefined;
}

/** Longest data URL kept as a preview: it's stored with every message, so only Telegram's tiny ones. */
const PREVIEW_MAX = 4096;

/**
 * Telegram's inline thumbnail of a photo or video as a data URL: the "stripped" one (type "i", a JPEG without
 * its standard header, ~0.5 KB) or else a small cached one. It comes with the message, so it costs no download.
 */
function previewOf(sizes: Api.TypePhotoSize[] | undefined): string | undefined {
  const s =
    sizes?.find((x): x is Api.PhotoStrippedSize => x instanceof Api.PhotoStrippedSize) ??
    sizes?.find((x): x is Api.PhotoCachedSize => x instanceof Api.PhotoCachedSize);
  if (!s?.bytes?.length) return undefined;
  const jpg = s instanceof Api.PhotoStrippedSize ? utils.strippedPhotoToJpg(Buffer.from(s.bytes)) : Buffer.from(s.bytes);
  // Not a JPEG (an unknown stripped format, a WebP thumb): browsers would show a broken image.
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) return undefined;
  const url = `data:image/jpeg;base64,${jpg.toString("base64")}`;
  return url.length <= PREVIEW_MAX ? url : undefined;
}

/** A photo's real sizes (no stripped/path ones), with their pixel dimensions. */
const photoSizes = (photo: Api.Photo) =>
  photo.sizes.filter((s): s is Api.PhotoSize | Api.PhotoSizeProgressive => (s instanceof Api.PhotoSize || s instanceof Api.PhotoSizeProgressive) && s.w > 0 && s.h > 0);

const largest = <T extends { w: number; h: number }>(list: T[]) => list.reduce<T | undefined>((m, s) => (!m || s.w * s.h > m.w * m.h ? s : m), undefined);

/** Preview and box size of a photo or video, for the chat to show before the file loads (only the keys that are known). */
function visualOf(msg: Api.Message): Pick<Attachment, "width" | "height" | "preview"> {
  let dims: { w: number; h: number } | undefined;
  let preview: string | undefined;
  if (msg.photo instanceof Api.Photo) {
    dims = largest(photoSizes(msg.photo));
    preview = previewOf(msg.photo.sizes);
  } else if (msg.document instanceof Api.Document) {
    dims = msg.document.attributes.find(
      (a): a is Api.DocumentAttributeVideo | Api.DocumentAttributeImageSize => a instanceof Api.DocumentAttributeVideo || a instanceof Api.DocumentAttributeImageSize,
    );
    preview = previewOf(msg.document.thumbs);
  }
  return {
    ...(dims && dims.w > 0 && dims.h > 0 ? { width: dims.w, height: dims.h } : {}),
    ...(preview ? { preview } : {}),
  };
}

/** Longest side of the photo the chat shows (Telegram's "x" size is 800 px); the viewer gets the original. */
const CHAT_PHOTO_PX = 1000;

/**
 * The size type ("x", "m"…) to download for a photo in the chat, or null when the original is already
 * about that small (then the chat uses the original, so viewing it full screen needs no second file).
 */
function chatPhotoType(photo: Api.Photo): string | null {
  const sizes = photoSizes(photo);
  const big = largest(sizes);
  const pick = largest(sizes.filter((s) => Math.max(s.w, s.h) <= CHAT_PHOTO_PX));
  return pick && big && pick !== big ? pick.type : null;
}

/*
 * Stickers. Their files are stored once per sticker (media/tg/stickers/<document id>, see lib/tg-media.ts), not
 * per message: the link carries the document id ("&sticker="), and the server checks the message really has it.
 * Static stickers are WebP, video stickers WebM (VP9 with alpha), animated ones gzipped Lottie JSON (.tgs).
 */

/** Telegram's encoding of a vector thumbnail (PhotoPathSize) into SVG path commands (core.telegram.org/api/files#vector-thumbnails). */
const PATH_LOOKUP = "AACAAAAHAAALMAAAQASTAVAAAZaacaaaahaaalmaaaqastava.az0123456789-,";

function svgPathOf(bytes: Buffer): string {
  let path = "M";
  for (const b of bytes) {
    if (b >= 128 + 64) path += PATH_LOOKUP[b - 128 - 64];
    else {
      if (b >= 128) path += ",";
      else if (b >= 64) path += "-";
      path += String(b & 63);
    }
  }
  return path + "z";
}

const isWebp = (b: Buffer) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;

/**
 * A sticker's inline thumbnail as a small data URL (it comes with the message: no download), in order of
 * preference: a WebP thumb (keeps transparency), the vector outline (on a 512×512 canvas), a JPEG thumb.
 */
function stickerPreviewOf(thumbs: Api.TypePhotoSize[] | undefined): string | undefined {
  const urls: { webp?: string; svg?: string; jpeg?: string } = {};
  for (const t of thumbs ?? []) {
    if ((t instanceof Api.PhotoStrippedSize || t instanceof Api.PhotoCachedSize) && t.bytes?.length) {
      const raw = Buffer.from(t.bytes);
      const b = t instanceof Api.PhotoStrippedSize ? utils.strippedPhotoToJpg(raw) : raw;
      if (isWebp(b)) urls.webp ??= `data:image/webp;base64,${b.toString("base64")}`;
      else if (isJpeg(b)) urls.jpeg ??= `data:image/jpeg;base64,${b.toString("base64")}`;
    } else if (t instanceof Api.PhotoPathSize && t.bytes?.length) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="rgba(128,128,128,0.22)" d="${svgPathOf(Buffer.from(t.bytes))}"/></svg>`;
      urls.svg ??= `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }
  }
  return [urls.webp, urls.svg, urls.jpeg].find((u) => u && u.length <= PREVIEW_MAX);
}

/** A sticker message's attachment: a link to its file (stored once per sticker), its type, size, emoji and inline preview. */
function stickerOf(acct: string, msg: Api.Message, peerId: string, doc: Api.Document): Attachment {
  const emoji = doc.attributes.find((x): x is Api.DocumentAttributeSticker => x instanceof Api.DocumentAttributeSticker)?.alt || undefined;
  const dims = doc.attributes.find(
    (x): x is Api.DocumentAttributeVideo | Api.DocumentAttributeImageSize => x instanceof Api.DocumentAttributeVideo || x instanceof Api.DocumentAttributeImageSize,
  );
  const preview = stickerPreviewOf(doc.thumbs);
  return {
    kind: "sticker",
    url: `${telegramMediaUrl(acct, peerId, msg.id)}&sticker=${doc.id.toString()}`,
    // Kept as before: the chat list shows it for a sticker-only message.
    label: `${emoji ?? ""} Sticker`.trim(),
    mime: doc.mimeType || undefined,
    size: Number(doc.size) || undefined,
    ...(emoji ? { emoji } : {}),
    ...(dims && dims.w > 0 && dims.h > 0 ? { width: dims.w, height: dims.h } : {}),
    ...(preview ? { preview } : {}),
  };
}

/** Telegram custom emoji in a message's text (msg.message): offsets and lengths in UTF-16 code units, like JS strings. */
function customEmojiOf(msg: Api.Message): CustomEmojiRange[] | undefined {
  const text = msg.message ?? "";
  const list = (msg.entities ?? [])
    .filter((e): e is Api.MessageEntityCustomEmoji => e instanceof Api.MessageEntityCustomEmoji)
    .filter((e) => e.offset >= 0 && e.length > 0 && e.offset + e.length <= text.length)
    .map((e) => ({ offset: e.offset, length: e.length, id: e.documentId.toString() }));
  return list.length ? list : undefined;
}

function attachmentsOf(acct: string, msg: Api.Message, peerId: string): Attachment[] {
  const a: Attachment[] = [];
  const url = telegramMediaUrl(acct, peerId, msg.id);
  const f = msg.file;
  const meta = {
    url,
    name: (f?.name as string | undefined) || undefined,
    mime: f?.mimeType || undefined,
    size: f?.size != null ? Number(f.size) || undefined : undefined,
    duration: durationOf(msg),
  };
  if (msg.photo) a.push({ kind: "image", url, label: "📷 Photo", ...visualOf(msg) });
  else if (msg.sticker) a.push(stickerOf(acct, msg, peerId, msg.sticker));
  else if (msg.voice) a.push({ ...meta, kind: "audio", voice: true, label: "🎤 Voice message" });
  else if (msg.gif) a.push({ ...meta, kind: "video", label: "GIF", ...visualOf(msg) });
  else if (msg.video) a.push({ ...meta, kind: "video", label: `🎬 ${meta.name ?? "Video"}`, ...visualOf(msg) });
  else if (msg.audio) a.push({ ...meta, kind: "audio", label: `🎵 ${meta.name ?? "Audio"}` });
  else if (msg.document) a.push({ ...meta, kind: "file", label: `📎 ${meta.name ?? "File"}` });
  else if (msg.geo && msg.geo instanceof Api.GeoPoint) a.push({ kind: "location", label: "📍 Location", url: `https://maps.google.com/?q=${msg.geo.lat},${msg.geo.long}` });
  else if (msg.contact) a.push({ kind: "other", label: `👤 ${msg.contact.firstName} ${msg.contact.phoneNumber}` });
  else if (msg.poll) a.push({ kind: "other", label: "📊 Poll" });
  return a;
}

/**
 * Stores one message (a duplicate is dropped by ingest). Returns ingest's result: null when nothing was added.
 * `countUnread`: count it as unread (live messages); otherwise the caller sets Telegram's own count.
 * `senderOf`: finds a group message's sender instead of GramJS's msg.getSender() (live messages: see liveSender).
 */
async function ingestMessage(
  acct: string,
  msg: Api.Message,
  opts: { chat?: unknown; known?: Known; countUnread?: boolean; senderOf?: () => Promise<unknown> },
) {
  if (!(msg instanceof Api.Message)) return null; // skip service messages (joins, pins…)
  const peerId = utils.getPeerId(msg.peerId);
  const chat = opts.chat ?? (await msg.getChat().catch(() => undefined));
  await rememberPeer(acct, peerId, chat, opts.known);
  const info = entityInfo(chat);
  let senderName: string | undefined;
  if (info.group && !msg.out) {
    const sender = await (opts.senderOf ?? (() => msg.getSender()))().catch(() => undefined);
    senderName = sender ? entityInfo(sender).title : undefined;
  }
  return await ingest({
    platform: "telegram",
    source: "user",
    accountId: storedAccount(acct),
    chatId: peerId,
    title: info.title,
    subtitle: info.subtitle,
    avatarUrl: photoUrl(acct, peerId, chat),
    tg: chatKind(chat),
    messageId: `${peerId}:${msg.id}`,
    direction: msg.out ? "out" : "in",
    senderName,
    text: msg.message ?? "",
    attachments: attachmentsOf(acct, msg, peerId),
    emoji: customEmojiOf(msg),
    at: msg.date * 1000,
    // Unread counts come from Telegram itself (the dialog's count), set by the caller. A live message
    // counts at once; the next sync puts Telegram's own count back.
    countUnread: opts.countUnread ?? false,
  });
}

/** Highest Telegram message id stored for a chat (to continue from it), or 0. */
async function lastStoredId(convId: string): Promise<number> {
  let max = 0;
  for (const m of await listMessages(convId, 20)) {
    const id = Number(/:(\d+)$/.exec(m.externalId ?? "")?.[1] ?? 0);
    if (id > max) max = id;
  }
  return max;
}

/** Messages loaded the first time a chat is opened. */
const HISTORY = 50;

/** Loads the last 50 messages of a chat the first time it's opened. */
export async function loadHistory(conv: Conversation) {
  const acct = accountOf(conv);
  const K = tgKeys(acct);
  const key = `${K.hist}${conv.id}`;
  if (!(await hasSession(acct)) || (await getMeta(key))) return;
  await withTelegram(
    acct,
    async (client, ctx) => {
      const peer = await resolvePeer(client, acct, conv.externalId);
      const msgs = await client.getMessages(peer, { limit: HISTORY });
      const chat = await client.getEntity(peer).catch(() => undefined);
      for (const m of [...msgs].reverse()) {
        if (ctx.aborted) return;
        await ingestMessage(acct, m, { chat });
      }
      if (chat) await refreshConversation(acct, conv.externalId, chat);
      // Move the sync's starting point only when these reach back to it (or are the whole chat). Past a
      // gap it stays put, so the sync fills the gap in, oldest first, instead of skipping it.
      const newest = msgs[0]?.id ?? 0;
      const oldest = msgs[msgs.length - 1]?.id ?? 0;
      const top = Number((await getMeta(K.top + conv.externalId)) ?? 0);
      if (newest > top && (!top || msgs.length < HISTORY || oldest <= top + 1)) await setMeta(K.top + conv.externalId, newest);
    },
    { what: "Loading the chat from Telegram" },
  );
  await setMeta(key, 1);
}

/* ---------- sync ---------- */

/** Most chats whose new messages are fetched in one sync; the rest wait for the next one. */
const MAX_FETCHES = 15;
/** New messages fetched per chat per sync (one request); a busier chat catches up over the next syncs. */
const FETCH_LIMIT = 100;
/** Chat photos downloaded per sync. */
const MAX_PHOTOS = 15;
/** A chat photo download that takes longer is given up (and not retried for a while). */
const PHOTO_MS = 15_000;
/** A pending "read" for a chat the sync no longer sees is dropped after this. */
const READ_PENDING_MAX_AGE = 24 * 3600_000;

async function syncBody(client: TelegramClient, until: number, ctx: Ctx) {
  const acct = ctx.acct;
  const K = tgKeys(acct);
  const PEER = K.peer;
  const TOP = K.top;
  const READ_PENDING = K.readPending;
  const SESSION_KEY = K.session;
  const firstRun = (await getMeta(K.syncLast)) == null;
  const [convList, known, tops, pendingReads, uid, muteRaw] = await Promise.all([
    listConversations(),
    metaWithPrefix(PEER),
    metaWithPrefix(TOP),
    metaWithPrefix(READ_PENDING),
    getMeta(K.uid),
    getMeta(K.muteDefaults),
  ]);
  const convs = new Map(convList.map((c) => [c.id, c]));
  const muteDefaults = parseMuteDefaults(muteRaw);
  let self = uid == null ? undefined : String(uid);
  // Accounts connected before user ids were recorded: note it now, so signing in again replaces this account.
  if (self == null) {
    const me = (await client.getMe().catch(() => null)) as Api.User | null;
    if (me?.id && (await getMeta(SESSION_KEY)) === ctx.sealed) {
      self = me.id.toString();
      await setMeta(K.uid, self);
    }
  }
  let fetches = 0;
  let checkedAt = Date.now();
  /** False once time is up, the caller gave up, or the account was signed out (or in again) meanwhile: don't bring its chats back. */
  const carryOn = async () => {
    if (ctx.aborted || Date.now() > until) return false;
    if (Date.now() - checkedAt > 2_000) {
      if ((await getMeta(SESSION_KEY)) !== ctx.sealed) return false;
      checkedAt = Date.now();
    }
    return true;
  };

  for (const d of await client.getDialogs({ limit: 60 })) {
    if (!d.id) continue;
    if (!(await carryOn())) break;
    const peerId = d.id.toString();
    const id = tgConvId(acct, peerId);
    if (d.entity) await rememberPeer(acct, peerId, d.entity, known);

    const top = d.message?.id ?? 0;
    let seen = Number(tops[TOP + peerId] ?? 0);
    // A chat stored before message ids were tracked: continue from its newest stored message.
    if (!seen && convs.has(id)) seen = await lastStoredId(id);
    let ingested = false;
    if (d.message && top > seen) {
      if (!seen) {
        // A chat new to the inbox: just its last message; opening it loads the history.
        ingested = Boolean(await ingestMessage(acct, d.message, { chat: d.entity, known }));
        await setMeta(TOP + peerId, top);
      } else if (fetches < MAX_FETCHES) {
        fetches++;
        // Oldest first from the last one seen, so a chat with more new messages than one fetch catches up
        // over several syncs instead of losing the ones in the middle.
        const msgs = await client.getMessages(d.inputEntity, { minId: seen, reverse: true, limit: FETCH_LIMIT });
        let last = seen;
        for (const m of msgs) {
          if (m.id <= last) continue;
          if (ctx.aborted) break;
          if (await ingestMessage(acct, m, { chat: d.entity, known })) ingested = true;
          last = m.id;
        }
        // Up to the newest message actually stored. None at all above `seen`: they were deleted, nothing to get.
        await setMeta(TOP + peerId, msgs.length ? last : top);
      }
    }

    let unread: number | undefined = d.unreadCount;
    const pending = pendingReads[READ_PENDING + peerId];
    if (pending != null) {
      // Read in the inbox while Telegram couldn't be told: tell it now, up to the message that was read then.
      const upTo = Number(String(pending).split(":")[0]) || 0;
      try {
        await client.markAsRead(d.inputEntity, upTo || undefined);
        await deleteMeta(READ_PENDING + peerId);
        // Messages that came after it are unread; Telegram's count is right again from the next sync.
        unread = upTo && top > upTo ? undefined : 0;
      } catch (e) {
        if (floodSeconds(e)) throw e;
        unread = undefined; // keep it read here; tried again next sync
      }
    }
    if (ingested || convs.has(id)) await refreshConversation(acct, peerId, d.entity, unread, ingested ? undefined : convs.get(id), dialogState(d, muteDefaults));
  }

  // Chat folders, on the same connection (fetched every few minutes, not every sync).
  if (await carryOn()) await syncFolders(client, acct, self);

  // Chat photos that browsers asked for (see lib/tg-avatars.ts).
  for (const w of await wantedAvatars(acct, MAX_PHOTOS)) {
    if (!(await carryOn())) break;
    try {
      const peer = (await savedPeer(acct, w.peer)) ?? (client._entityCache.get(w.peer) as Api.TypeInputPeer | undefined);
      if (!peer) {
        await avatarMissing(acct, w.peer, w.photo);
        continue;
      }
      const loc = new Api.InputPeerPhotoFileLocation({ peer, photoId: helpers.returnBigInt(w.photo), big: false });
      // Each photo has its own deadline, so one that hangs can't hold up the others.
      const data = await withTimeout(client.downloadFile(loc, { dcId: w.dc }), PHOTO_MS, "Downloading a chat photo");
      if (Buffer.isBuffer(data) && data.length) await storeAvatar(acct, w.peer, w.photo, data);
      else await avatarMissing(acct, w.peer, w.photo);
    } catch (e) {
      // Whatever went wrong, stop asking for this photo for a while (its entry is removed), so it can't
      // come back in every sync. Telegram's 400s (PHOTO_INVALID, CHANNEL_PRIVATE…) just mean "no photo".
      await avatarMissing(acct, w.peer, w.photo).catch(() => {});
      if (floodSeconds(e)) throw e; // stop; noteError records the wait
      if ((e as { code?: unknown })?.code !== 400) console.error("[telegram account] chat photo not available:", errCode(e));
    }
  }

  // Pending reads of chats no longer among the recent ones: give up on them after a day.
  for (const [k, v] of Object.entries(pendingReads)) {
    const at = Number(String(v).split(":")[1]) || 0;
    if (Date.now() - at > READ_PENDING_MAX_AGE) await deleteMeta(k);
  }

  // The first sync of a new sign-in brings many chats at once: have inboxes reload.
  if (firstRun && !ctx.aborted && (await getMeta(SESSION_KEY)) === ctx.sealed) await publish({ type: "reset" });
}

/**
 * Imports new messages, unread counts, names and photos of your recent chats.
 * Throttled: does nothing if a sync ran in the last ~20 s, one is running, another instance is using
 * the account, or Telegram asked us to wait. Never throws.
 * Worst case ≈ DESTROY_MS + CONNECT_MS + 70 s + DESTROY_MS (callers' maxDuration must allow it).
 */
export async function syncTelegram(): Promise<void> {
  try {
    await loadSettings();
    if (!telegramUserAvailable()) return;
    // Every account at once: each has its own connection, lease and throttle.
    await Promise.all((await connectedAccounts()).map((a) => syncAccount(a)));
  } catch (e) {
    console.error("[telegram account] sync failed:", errWhere(e));
  }
}

async function syncAccount(acct: string): Promise<void> {
  const K = tgKeys(acct);
  // Every inbox poll and chat photo asks; check the shared store at most every few seconds per instance.
  if (syncingBy[acct] || shuttingDown() || Date.now() - (syncTriedBy[acct] ?? 0) < 3_000) return;
  syncingBy[acct] = true;
  syncTriedBy[acct] = Date.now();
  try {
    const flood = await kvGet<number>(K.flood);
    if (flood && flood > Date.now()) return;
    // Atomic, so only one instance per interval gets past here.
    if ((await kvIncr(K.syncMark, liveBy[acct]?.active ? LIVE_SYNC_EVERY : SYNC_EVERY)) !== 1) return;
    const sealed = await withTelegram(
      acct,
      async (client, ctx) => {
        await syncBody(client, Date.now() + 50_000, ctx);
        return ctx.sealed;
      },
      { waitMs: 0, timeoutMs: 70_000, what: "Syncing Telegram" },
    );
    // Signed out (or in again) meanwhile: this sync wasn't of the current account.
    if ((await getMeta(K.session)) !== sealed) return;
    await setMeta(K.syncLast, Date.now());
    await deleteMeta(K.syncError);
  } catch (e) {
    if (e instanceof LeaseBusyError) return; // another instance is using the account; a later poll syncs
    console.error(`[telegram account ${acct}] sync failed:`, errWhere(e));
    await setMeta(K.syncError, friendly(e)).catch(() => {});
  } finally {
    syncingBy[acct] = false;
  }
}

/* ---------- live updates (one machine only) ---------- */

/*
 * While an inbox is looked at, each signed-in account keeps its connection open and Telegram pushes new
 * messages to it (incoming ones, and the ones you send from your phone). Never on Vercel: instances there
 * are short-lived, so the sync alone brings new messages.
 * - The holder is one more user of the shared connection (withTelegram), so sends, media and the sync reuse
 *   it, and the lease rules don't change: once the holder lets go and nobody else uses the connection, it
 *   closes and the lease is released.
 * - Every visible inbox poll re-arms it (touchTelegramLive); it lets go LIVE_IDLE_MS after the last one.
 * - If a hold ends badly (lease lost or busy, connection failed), polls don't start another for LIVE_RETRY_MS.
 * - A live message is stored exactly like the sync stores it (ingestMessage; ingest drops duplicates by
 *   message id, so the sync fetching it too is harmless).
 * - The stored "top" (newest imported message id per chat) is moved up only when nothing in between can have
 *   been missed (see Live.chains), so the sync never skips a message the live connection didn't store.
 */

/** Released this long after the last visible inbox poll. */
const LIVE_IDLE_MS = 3 * 60_000;
/** After a hold that ended badly, polls don't start another before this. */
const LIVE_RETRY_MS = 30_000;
/** A hold ends after this anyway; the next poll opens a fresh one. */
const LIVE_MAX_MS = 12 * 3600_000;
/** A connection that stays down this long (GramJS gave up reconnecting) ends the hold. */
const LIVE_DOWN_MS = 30_000;
/** Each live message gets this long (finding its chat, storing it); then the next one goes ahead. */
const LIVE_MSG_MS = 30_000;
/** Messages waiting to be stored; past this they're left to the sync. */
const LIVE_QUEUE_MAX = 500;
/** Chat details looked up for live messages are reused for this long. */
const LIVE_ENTITY_MS = 10 * 60_000;

interface Live {
  acct: string;
  /** Connected and listening. */
  active: boolean;
  /** Set to end the hold (idle, stopping, failed): queued messages are then left to the sync. */
  stopping: boolean;
  /** Ends the holder's current pause early. */
  wake: () => void;
  /** The sealed session of the connection (for noteError). */
  sealed?: string;
  /** When live messages last checked that the session is still the account's (see liveCurrent). */
  checkedAt: number;
  /** Bumped when the connection dropped or Telegram said updates were lost: nothing before it can be chained. */
  gen: number;
  /**
   * Per update box ("common": private chats and basic groups; "c<id>": one channel or supergroup): the last
   * pts seen, and how many gaps (pts jumps: updates that never arrived) there were.
   */
  boxes: Map<string, { pts: number; gaps: number }>;
  /** The unbroken stretch of updates each update came in ("<gen>:<box>:<gaps>"). */
  tags: WeakMap<object, string>;
  /**
   * Per chat: ids stored live within one unbroken stretch (tag). Top may go from T up to a new message M only
   * when T is one of them: every message after T then came in the same stretch and was stored in order.
   * A failed message leaves the chat with tag "" so nothing chains across it.
   */
  chains: Map<string, { tag: string; ids: number[] }>;
  /** Message ids per chat still waiting in the queue (top must not pass them). */
  queued: Map<string, Set<number>>;
  /** Live messages are stored one at a time, in the order they arrived. */
  queue: Promise<void>;
  pending: number;
  /** Chats and group senders looked up for live messages, by peer id (GramJS would page through the dialog list, or re-fetch the message). */
  entities: Map<string, { e: unknown; at: number }>;
}

/**
 * Called by every inbox poll from a page someone is looking at: keeps (or starts) the live connection of
 * each signed-in account. Cheap, never throws; does nothing on Vercel.
 */
export function touchTelegramLive(): void {
  try {
    if (process.env.VERCEL || shuttingDown()) return;
    const now = Date.now();
    G.__tgLiveTouchedAt = now;
    // Polls come often; look for accounts to start at most every few seconds.
    if (now - (G.__tgLiveArmedAt ?? 0) < 3_000) return;
    G.__tgLiveArmedAt = now;
    armLive().catch((e) => console.error("[telegram account] live updates not started:", errWhere(e)));
  } catch (e) {
    console.error("[telegram account] live updates not started:", errWhere(e));
  }
}

async function armLive() {
  await loadSettings();
  if (!telegramUserAvailable()) return;
  for (const acct of await connectedAccounts()) {
    if (liveBy[acct] || (liveRetryBy[acct] ?? 0) > Date.now()) continue;
    // Telegram asked us to wait: not even a connect until then.
    const flood = await kvGet<number>(tgKeys(acct).flood);
    if (flood && flood > Date.now()) continue;
    // Checked again after the awaits: another poll may have started it meanwhile.
    if (liveBy[acct] || shuttingDown()) continue;
    void runLive(acct);
  }
}

/** Holds the account's connection and listens until idle, stopped or failed. Never throws. */
async function runLive(acct: string) {
  const K = tgKeys(acct);
  let wake = () => {};
  const L: Live = {
    acct,
    active: false,
    stopping: false,
    wake: () => wake(),
    checkedAt: 0,
    gen: 0,
    boxes: new Map(),
    tags: new WeakMap(),
    chains: new Map(),
    queued: new Map(),
    queue: Promise.resolve(),
    pending: 0,
    entities: new Map(),
  };
  liveBy[acct] = L;
  const pause = (ms: number) =>
    new Promise<void>((r) => {
      const t = setTimeout(r, ms);
      wake = () => {
        clearTimeout(t);
        r();
      };
    });
  let failed = true;
  try {
    await withTelegram(
      acct,
      async (client, ctx) => {
        L.sealed = ctx.sealed;
        const detach = listenLive(L, client);
        try {
          // Asking for the update state tells Telegram to push this connection updates from now on.
          await withTimeout(client.invoke(new Api.updates.GetState()), 15_000, "Starting live updates");
          L.active = true;
          const started = Date.now();
          let checked = started;
          let downSince: number | undefined;
          for (;;) {
            if (L.stopping || ctx.aborted || shuttingDown()) break;
            if (Date.now() - (G.__tgLiveTouchedAt ?? 0) > LIVE_IDLE_MS || Date.now() - started > LIVE_MAX_MS) break;
            await pause(5_000);
            if (client.connected) downSince = undefined;
            else {
              downSince ??= Date.now();
              // GramJS gave up reconnecting: let go (a later poll opens a fresh connection) instead of holding a dead one.
              if (Date.now() - downSince > LIVE_DOWN_MS) throw new Error(platform.tgLiveDropped.en);
            }
            if (Date.now() - checked >= 15_000) {
              checked = Date.now();
              // Signed out, or signed in again (a new session): this connection isn't the account's any more.
              if ((await getMeta(K.session)) !== ctx.sealed) break;
            }
          }
          // Idle, stopped or signed out: not a failure, so the next poll may start it again at once.
          failed = ctx.aborted;
        } finally {
          L.active = false;
          L.stopping = true;
          detach();
        }
      },
      { waitMs: 0, timeoutMs: LIVE_MAX_MS + 60_000, what: "Live updates" },
    );
  } catch (e) {
    failed = true;
    if (!(e instanceof LeaseBusyError) && !shuttingDown()) console.error(`[telegram account ${acct}] live updates stopped:`, errWhere(e));
  } finally {
    L.active = false;
    L.stopping = true;
    L.wake();
    if (failed) liveRetryBy[acct] = Date.now() + LIVE_RETRY_MS;
    if (liveBy[acct] === L) liveBy[acct] = undefined;
  }
}

/** Adds the update handlers to the client; returns a function that removes them. */
function listenLive(L: Live, client: TelegramClient): () => void {
  // GramJS calls these without waiting and only logs what they throw; still, nothing may escape them.
  const raw = new Raw({});
  const onRaw = (u: unknown) => {
    try {
      noteUpdate(L, u);
    } catch (e) {
      L.gen++;
      console.error("[telegram account] live update not understood:", errWhere(e));
    }
  };
  const news = new NewMessage({});
  const onNew = (e: NewMessageEvent) => {
    try {
      enqueueLive(L, client, e);
    } catch (err) {
      L.gen++;
      console.error("[telegram account] live message not handled:", errWhere(err));
    }
  };
  // Raw first: it tags each update before the message handler sees it.
  client.addEventHandler(onRaw, raw);
  client.addEventHandler(onNew, news);
  return () => {
    client.removeEventHandler(onNew, news);
    client.removeEventHandler(onRaw, raw);
  };
}

/**
 * Checks that updates arrive without gaps (each update's pts follows the previous one of its box) and tags
 * each update with its unbroken stretch. A gap, a dropped connection or "too many updates" starts a new one.
 */
function noteUpdate(L: Live, u: unknown) {
  if (u instanceof UpdateConnectionState || u instanceof Api.UpdatesTooLong) {
    L.gen++;
    return;
  }
  if (u instanceof Api.UpdateChannelTooLong) {
    const b = L.boxes.get(`c${u.channelId}`);
    if (b) b.gaps++;
    return;
  }
  const x = u as { pts?: unknown; ptsCount?: unknown; channelId?: unknown; message?: { peerId?: unknown } };
  if (typeof x.pts !== "number" || typeof x.ptsCount !== "number") return;
  const peer = x.message?.peerId;
  const key = x.channelId != null ? `c${x.channelId}` : peer instanceof Api.PeerChannel ? `c${peer.channelId}` : "common";
  let b = L.boxes.get(key);
  if (!b) L.boxes.set(key, (b = { pts: x.pts, gaps: 0 })); // the first one seen: nothing to compare with yet
  else if (x.pts - x.ptsCount === b.pts) b.pts = x.pts;
  else if (x.pts > b.pts) {
    // Updates in between never came (or were our own requests' results): don't chain across them.
    b.pts = x.pts;
    b.gaps++;
  }
  L.tags.set(u as object, `${L.gen}:${key}:${b.gaps}`);
}

function enqueueLive(L: Live, client: TelegramClient, e: NewMessageEvent) {
  const msg = e.message;
  if (L.stopping || !(msg instanceof Api.Message)) return;
  if (L.pending >= LIVE_QUEUE_MAX) {
    // Too many at once: the sync fetches these, and nothing queued before may chain past them.
    L.gen++;
    return;
  }
  const tag = L.tags.get(e.originalUpdate as object);
  const peerId = utils.getPeerId(msg.peerId);
  let ids = L.queued.get(peerId);
  if (!ids) L.queued.set(peerId, (ids = new Set()));
  ids.add(msg.id);
  L.pending++;
  L.queue = L.queue.then(async () => {
    let cancelled = false;
    try {
      if (!L.stopping) await withTimeout(storeLive(L, client, msg, peerId, tag, () => cancelled), LIVE_MSG_MS, "Storing a live message");
    } catch (err) {
      cancelled = true;
      // Left to the sync; top can't move past this message until the sync has it.
      L.chains.set(peerId, { tag: "", ids: [] });
      if (!L.stopping) {
        console.error(`[telegram account ${L.acct}] live message not stored:`, errWhere(err));
        await noteError(err, L.acct, L.sealed);
      }
    } finally {
      L.pending--;
      const q = L.queued.get(peerId);
      q?.delete(msg.id);
      if (q && !q.size) L.queued.delete(peerId);
    }
  });
}

/** Stores one live message like the sync would, and moves the chat's top up when that's safe. */
async function storeLive(L: Live, client: TelegramClient, msg: Api.Message, peerId: string, tag: string | undefined, cancelled: () => boolean) {
  const acct = L.acct;
  const K = tgKeys(acct);
  const chat = await liveChat(L, client, msg, peerId);
  if (chat === undefined) throw new Error("Couldn't tell which chat a new Telegram message belongs to.");
  // Signed out (or in again) meanwhile: storing it would bring back a chat of an account that's gone.
  if (cancelled() || !(await liveCurrent(L))) return;
  // A chat new to the inbox gets a top from its first message (below), as the sync does for new chats.
  const isNew = !Number((await getMeta(K.top + peerId)) ?? 0) && !(await getConversation(tgConvId(acct, peerId)));
  const res = await ingestMessage(acct, msg, { chat, countUnread: true, senderOf: () => liveSender(L, client, msg) });
  if (cancelled() || !(await liveCurrent(L))) return;

  const chain = L.chains.get(peerId);
  const top = Number((await getMeta(K.top + peerId)) ?? 0) || 0;
  const earlier = [...(L.queued.get(peerId) ?? [])].some((id) => id < msg.id);
  // Without a top the sync would continue from the newest stored message, past any it missed in between.
  // This message's id goes into the chain below, so later ones move top on from it.
  if (isNew && res && !top) await setMeta(K.top + peerId, msg.id);
  else if (tag && chain?.tag === tag && chain.ids.includes(top) && msg.id > top && !earlier && !cancelled()) await setMeta(K.top + peerId, msg.id);
  if (tag && chain?.tag === tag) {
    chain.ids.push(msg.id);
    if (chain.ids.length > 20) chain.ids.shift();
  } else if (tag) L.chains.set(peerId, { tag, ids: [msg.id] });

  // Name, photo and folder attributes, as the sync would bring them in line (the unread count was counted by ingest).
  await refreshConversation(acct, peerId, chat, undefined, res?.conversation);
}

/**
 * The chat a live message belongs to: as sent with the update, else looked up with one small request.
 * GramJS's own msg.getChat() would page through the dialog list instead. undefined: leave it to the sync.
 */
async function liveChat(L: Live, client: TelegramClient, msg: Api.Message, peerId: string): Promise<unknown> {
  const sent = (msg as unknown as { chat?: unknown }).chat;
  if (L.entities.size > 1000) L.entities.clear();
  if (sent && !(sent as { min?: boolean }).min) {
    L.entities.set(peerId, { e: sent, at: Date.now() });
    return sent;
  }
  const hit = L.entities.get(peerId);
  if (hit && Date.now() - hit.at < LIVE_ENTITY_MS) return hit.e;
  const flood = await kvGet<number>(tgKeys(L.acct).flood);
  if (!(flood && flood > Date.now())) {
    const peer = (await savedPeer(L.acct, peerId)) ?? cachedPeer(client, peerId);
    if (peer) {
      const e = await withTimeout(client.getEntity(peer), 10_000, "Reading a Telegram chat");
      L.entities.set(peerId, { e, at: Date.now() });
      return e;
    }
  }
  // A partial copy still has the name (its photo isn't used).
  return sent;
}

/** The input peer GramJS has cached for an id, or undefined (its cache throws when it has none). */
function cachedPeer(client: TelegramClient, id: string): Api.TypeInputPeer | undefined {
  try {
    return client._entityCache.get(id) as Api.TypeInputPeer | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the holder may still store messages: not stopping, and the session is still the one it connected
 * with (read at most every 2 s, like the sync's carryOn). Once it isn't, the hold ends.
 */
async function liveCurrent(L: Live): Promise<boolean> {
  if (L.stopping) return false;
  if (Date.now() - L.checkedAt < 2_000) return true;
  if ((await getMeta(tgKeys(L.acct).session)) !== L.sealed) {
    L.stopping = true;
    L.wake();
    return false;
  }
  L.checkedAt = Date.now();
  return !L.stopping;
}

/**
 * A live group message's sender (for its name). Basic groups' updates carry no users, and GramJS's
 * msg.getSender() would then make one or two requests per message (users.GetUsers, or re-fetching the
 * message). Here: as sent with the update, else looked up once per sender (reused for a while), and only
 * when its access hash is already known. undefined: the message is stored without a sender name.
 */
async function liveSender(L: Live, client: TelegramClient, msg: Api.Message): Promise<unknown> {
  const id = msg.senderId?.toString();
  if (!id) return undefined;
  const sent = msg.sender;
  if (sent && !(sent as { min?: boolean }).min) {
    L.entities.set(id, { e: sent, at: Date.now() });
    return sent;
  }
  const hit = L.entities.get(id);
  if (hit && Date.now() - hit.at < LIVE_ENTITY_MS) return hit.e ?? sent;
  const flood = await kvGet<number>(tgKeys(L.acct).flood);
  if (flood && flood > Date.now()) return sent;
  const peer = cachedPeer(client, id);
  if (!peer) return sent;
  try {
    const e = await withTimeout(client.getEntity(peer), 10_000, "Reading a Telegram user");
    L.entities.set(id, { e, at: Date.now() });
    return e;
  } catch (err) {
    // Not asked again for a minute; a flood wait pauses the sync like any other.
    L.entities.set(id, { e: sent, at: Date.now() - LIVE_ENTITY_MS + 60_000 });
    if (floodSeconds(err)) await noteError(err, L.acct, L.sealed);
    return sent;
  }
}

/** Stopping the process: end every live hold and close every connection now; the leases are released once closed. */
async function closeAllTelegram() {
  for (const L of Object.values(liveBy)) {
    if (!L) continue;
    L.stopping = true;
    L.wake();
  }
  for (const s of Object.values(sharedBy)) s?.close();
  await Promise.allSettled(Object.values(closingBy));
}
onShutdown("telegram", closeAllTelegram);

/* ---------- sending ---------- */

export async function sendTelegramUser(acct: string, peerId: string, text: string): Promise<string> {
  return withTelegram(
    acct,
    async (client) => {
      // parseMode false: send the text exactly as typed (GramJS would otherwise read it as markdown).
      const m = await client.sendMessage(await resolvePeer(client, acct, peerId), { message: text, parseMode: false });
      return `${peerId}:${m.id}`;
    },
    { what: "Sending to Telegram" },
  );
}

/**
 * Marks a chat read on Telegram too. Best effort: never throws. If Telegram can't be told now (e.g. another
 * instance is busy with the account), the next sync does it, so the chat doesn't turn unread again.
 * `clearMark`: the chat was marked as unread in Telegram; its apps drop that mark when the chat is opened.
 */
export async function markReadTelegramUser(acct: string, peerId: string, clearMark = false): Promise<void> {
  const K = tgKeys(acct);
  try {
    if (!(await hasSession(acct))) return;
    await withTelegram(
      acct,
      async (client) => {
        const peer = await resolvePeer(client, acct, peerId);
        await client.markAsRead(peer);
        if (clearMark) await client.invoke(new Api.messages.MarkDialogUnread({ peer: new Api.InputDialogPeer({ peer }), unread: false }));
      },
      { waitMs: 10_000, timeoutMs: 15_000, what: "Marking read" },
    );
    await deleteMeta(K.readPending + peerId);
  } catch {
    try {
      // Up to the newest message the inbox had then: newer ones the user hasn't seen stay unread.
      const upTo = Number((await getMeta(K.top + peerId)) ?? 0) || 0;
      await setMeta(K.readPending + peerId, `${upTo}:${Date.now()}`);
    } catch {
      /* the chat just stays unread in the Telegram app */
    }
  }
}

/**
 * Sends a photo, voice message or file from your account (as you).
 * Worst case ≈ DESTROY_MS + 15 s wait + CONNECT_MS + 180 s + DESTROY_MS ≈ 230 s: the calling route needs maxDuration 300.
 */
export async function sendTelegramUserFile(acct: string, peerId: string, f: OutgoingFile, caption: string): Promise<string> {
  const kind = attachmentKind(f);
  const seconds = Math.max(1, Math.round(f.duration ?? 0));
  // GramJS can't read a file's length or size itself. Without them Telegram shows a 0:00, 1×1 player,
  // so videos (MP4 only: what Telegram plays inline) and music go as media only when the browser could read them.
  const playableVideo = kind === "video" && f.mime === "video/mp4" && f.duration && f.width && f.height;
  const music = kind === "audio" && !f.voice && f.duration;
  const attributes = f.voice
    ? [new Api.DocumentAttributeAudio({ voice: true, duration: seconds })]
    : playableVideo
      ? [new Api.DocumentAttributeVideo({ duration: f.duration!, w: f.width!, h: f.height!, supportsStreaming: true })]
      : music
        ? [new Api.DocumentAttributeAudio({ duration: seconds, title: f.name.replace(/\.[^.]+$/, "") })]
        : undefined;
  return withTelegram(
    acct,
    async (client) => {
      const m = await client.sendFile(await resolvePeer(client, acct, peerId), {
        file: new CustomFile(f.name, f.data.length, "", f.data),
        caption,
        parseMode: false,
        // Big images and GIFs as files: as photos they'd be flattened or refused (photo limit 10 MB).
        forceDocument:
          kind === "file" ||
          f.mime === "image/gif" ||
          (kind === "image" && f.data.length > 10 * 1024 * 1024) ||
          (kind === "video" && !playableVideo) ||
          (kind === "audio" && !f.voice && !music),
        voiceNote: f.voice,
        supportsStreaming: Boolean(playableVideo),
        attributes,
        workers: 2,
      });
      return `${peerId}:${m.id}`;
    },
    // Up to 50 MB goes up to Telegram from here.
    { timeoutMs: 180_000, what: "Sending the file to Telegram" },
  );
}

/**
 * A message's photo, video, voice, audio, sticker or file (up to 50 MB), or null if it has none.
 * `sticker`: a document id the message must be the sticker of (else null), for files stored once per sticker.
 * Throws TelegramBusyError when another instance holds the account for more than ~20 s.
 * Worst case ≈ DESTROY_MS + 20 s wait + CONNECT_MS + 95 s + DESTROY_MS ≈ 150 s, plus storing the file.
 * `size: "chat"`: for a photo, a medium size (~800 px) instead of the original; `full` says which one came back.
 * Other files ignore it. If a sync already holds this account's connection in this instance, this joins it
 * (withTelegram shares one client per instance) instead of waiting for the lease.
 */
export async function downloadMessageMedia(
  acct: string,
  peerId: string,
  id: number,
  size?: "chat",
  sticker?: string,
): Promise<{ data: Buffer; mime: string; name: string; full: boolean } | null | "too-large"> {
  return withTelegram(
    acct,
    async (client) => {
      const [msg] = await client.getMessages(await resolvePeer(client, acct, peerId), { ids: [id] });
      if (!msg?.media) return null;
      // Asked for as a shared sticker file (stored once per sticker): only if this message really is that sticker,
      // so nothing else can ever be stored under (or read from) that sticker's key.
      if (sticker !== undefined && msg.sticker?.id.toString() !== sticker) return null;
      if (!msg.photo && !msg.document) return null;
      const thumb = size === "chat" && msg.photo instanceof Api.Photo ? chatPhotoType(msg.photo) : null;
      if (thumb) {
        // GramJS picks a photo size by its type string at runtime (getThumb in telegram/client/downloads.js);
        // its typings only list an index or a PhotoSize, and a PhotoSizeProgressive object isn't matched.
        const data = await client.downloadMedia(msg, { thumb: thumb as unknown as number });
        if (Buffer.isBuffer(data) && data.length) return { data, mime: "image/jpeg", name: `photo-${id}.jpg`, full: false };
        // Size not found after all: fall through to the original.
      }
      if (msg.file?.size != null && Number(msg.file.size) > MAX_UPLOAD_BYTES) return "too-large";
      const data = await client.downloadMedia(msg, {});
      if (!Buffer.isBuffer(data) || !data.length) return null;
      if (msg.photo) return { data, mime: "image/jpeg", name: `photo-${id}.jpg`, full: true };
      if (msg.sticker) {
        const mime = msg.sticker.mimeType || "application/octet-stream";
        return { data, mime, name: `sticker-${msg.sticker.id.toString()}.${stickerExt(mime)}`, full: true };
      }
      const mime = msg.file?.mimeType || "application/octet-stream";
      const ext = mime.split("/")[1]?.split(";")[0]?.replace(/[^a-z0-9]/g, "") || "bin";
      return { data, mime, name: (msg.file?.name as string | undefined) || `${msg.voice ? "voice" : "file"}-${id}.${ext}`, full: true };
    },
    { waitMs: 20_000, timeoutMs: 95_000, what: "Downloading from Telegram" },
  );
}

/** File extension of a sticker or custom emoji by its type. */
const stickerExt = (mime: string) => (mime === "application/x-tgsticker" ? "tgs" : mime === "video/webm" ? "webm" : mime === "image/webp" ? "webp" : "bin");

/** A custom emoji's file; "missing" when Telegram doesn't have it (or it's over 50 MB), "failed" when its download failed. */
export type EmojiFile = { data: Buffer; mime: string; name: string } | "missing" | "failed";

/**
 * Custom emoji files by document id (one request for all of them, then one download each). Every id asked for
 * is in the result: "missing" only when Telegram's answer left it out (or it's over 50 MB), "failed" when its
 * own download failed (worth trying again: the others are still returned). Throws when the request itself
 * fails, and TelegramBusyError like downloadMessageMedia.
 */
export async function downloadCustomEmoji(acct: string, ids: string[]): Promise<Map<string, EmojiFile>> {
  return withTelegram(
    acct,
    async (client, ctx) => {
      const out = new Map<string, EmojiFile>();
      const docs = await client.invoke(new Api.messages.GetCustomEmojiDocuments({ documentId: ids.map((id) => helpers.returnBigInt(id)) }));
      const listed = new Set<string>();
      for (const d of docs) {
        if (!(d instanceof Api.Document)) continue;
        const id = d.id.toString();
        if (!ids.includes(id) || listed.has(id)) continue;
        listed.add(id);
        if (ctx.aborted) continue;
        if (Number(d.size) > MAX_UPLOAD_BYTES) {
          out.set(id, "missing");
          continue;
        }
        try {
          const data = await client.downloadMedia(new Api.MessageMediaDocument({ document: d }), {});
          if (!Buffer.isBuffer(data) || !data.length) {
            out.set(id, "failed");
            continue;
          }
          const mime = d.mimeType || "application/octet-stream";
          out.set(id, { data, mime, name: `emoji-${id}.${stickerExt(mime)}` });
        } catch (e) {
          // One emoji's download (FILE_REFERENCE_EXPIRED, a dropped connection…) doesn't cost the others theirs.
          console.error("[telegram account] custom emoji download failed:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
          out.set(id, "failed");
        }
      }
      for (const id of ids) if (!out.has(id)) out.set(id, listed.has(id) ? "failed" : "missing");
      return out;
    },
    { waitMs: 20_000, timeoutMs: 60_000, what: "Getting custom emoji from Telegram" },
  );
}

/* ---------- sticker picker ---------- */

/*
 * The account's stickers for the composer's picker: recently used, favorites and installed sets (GetRecentStickers,
 * GetFavedStickers, GetAllStickers, then GetStickerSet per set). The whole answer is kept in kv for STICKER_LIST_TTL
 * (shared by every instance), so the picker opens at once and Telegram isn't asked each time.
 * What's needed to download and to send each sticker (StickerRef: id, access hash, file reference, DC, type) is kept
 * in meta, one key per document ("tgu.stickerdoc[@acct]:<document id>", JSON), written only when new or changed and
 * before the list is answered, so the picker's thumbnails and sends work on any instance.
 * A file reference expires now and then (FILE_REFERENCE_EXPIRED): the sticker's own set (named in its
 * DocumentAttributeSticker) is asked for again, else the recent and favorite lists, and the call is retried once.
 */

export type StickerItem = { id: string; emoji: string; mime: string; width?: number; height?: number };
export type StickerLists = { recent: StickerItem[]; faved: StickerItem[]; sets: { id: string; title: string; items: StickerItem[] }[] };

/** A sticker document as Telegram needs it back. Ids and hashes as decimal strings, the file reference in base64. */
type StickerRef = {
  id: string;
  accessHash: string;
  fileReference: string;
  dcId: number;
  mimeType: string;
  size?: number;
  emoji?: string;
  /** Its sticker set (InputStickerSetID), to get a fresh file reference. */
  set?: { id: string; accessHash: string };
};

const stickerSuffix = (acct: string) => (acct === MAIN ? "" : `@${acct}`);
const stickerListKey = (acct: string) => `tg.stickers.list${stickerSuffix(acct)}`;
const stickerDocPrefix = (acct: string) => `tgu.stickerdoc${stickerSuffix(acct)}:`;
/** How long the picker's list is kept (a list cut short by STICKER_SETS_MS: only a minute, so the next one completes it). */
const STICKER_LIST_TTL = 10 * 60_000;
const STICKER_LIST_PARTIAL_TTL = 60_000;
/** Installed sets fetched for the picker (one GetStickerSet each). */
const STICKER_SETS_MAX = 20;
/** Sets still missing this long after the connection is ready are left out of this answer. */
const STICKER_SETS_MS = 15_000;
const STICKER_SETS_PARALLEL = 4;
/** Cap of each first request (recent, favorites, installed sets). With the sets' time (+3 s for the last ones) well under 40 s. */
const STICKER_LISTS_MS = 12_000;
/** The list as kept in kv, with when it expires (a sent sticker updates it without giving it more time). */
type CachedStickerLists = StickerLists & { until?: number };

const GS = globalThis as unknown as { __tgStickerLoads?: Map<string, Promise<StickerLists>>; __tgStickerRefs?: Map<string, StickerRef> };
/** One list load per account in this instance at a time. */
const stickerLoads = (GS.__tgStickerLoads ??= new Map());
/** Refs this instance has seen ("<acct>:<document id>"), so a thumbnail or a send needn't read them back. */
const stickerRefs = (GS.__tgStickerRefs ??= new Map());
const STICKER_REFS_MAX = 20_000;

function keepRef(acct: string, r: StickerRef) {
  if (stickerRefs.size >= STICKER_REFS_MAX) stickerRefs.clear();
  stickerRefs.set(`${acct}:${r.id}`, r);
}

const isFileRefError = (e: unknown) => /^FILE_REFERENCE_/.test(errCode(e));

/** A sticker document's picker item and ref, or null when it isn't a sticker. */
function stickerDocOf(d: Api.TypeDocument): { item: StickerItem; ref: StickerRef } | null {
  if (!(d instanceof Api.Document)) return null;
  const attr = d.attributes.find((x): x is Api.DocumentAttributeSticker => x instanceof Api.DocumentAttributeSticker);
  if (!attr) return null;
  const dims = d.attributes.find(
    (x): x is Api.DocumentAttributeVideo | Api.DocumentAttributeImageSize => x instanceof Api.DocumentAttributeVideo || x instanceof Api.DocumentAttributeImageSize,
  );
  const id = d.id.toString();
  const mime = d.mimeType || "application/octet-stream";
  const set = attr.stickerset instanceof Api.InputStickerSetID ? { id: attr.stickerset.id.toString(), accessHash: attr.stickerset.accessHash.toString() } : undefined;
  return {
    item: { id, emoji: attr.alt || "", mime, ...(dims && dims.w > 0 && dims.h > 0 ? { width: dims.w, height: dims.h } : {}) },
    ref: {
      id,
      accessHash: d.accessHash.toString(),
      fileReference: Buffer.from(d.fileReference).toString("base64"),
      dcId: d.dcId,
      mimeType: mime,
      ...(Number(d.size) > 0 ? { size: Number(d.size) } : {}),
      ...(attr.alt ? { emoji: attr.alt } : {}),
      ...(set ? { set } : {}),
    },
  };
}

/** Saves the refs that are new or changed (one meta read for the account's refs, then only the writes needed). */
async function saveStickerRefs(acct: string, refs: StickerRef[]): Promise<void> {
  if (!refs.length) return;
  for (const r of refs) keepRef(acct, r);
  const prefix = stickerDocPrefix(acct);
  const stored: Record<string, string | number> = refs.length > 1 ? await metaWithPrefix(prefix) : { [prefix + refs[0].id]: (await getMeta(prefix + refs[0].id)) ?? "" };
  const changed = refs.filter((r) => stored[prefix + r.id] !== JSON.stringify(r));
  for (let i = 0; i < changed.length; i += 25) await Promise.all(changed.slice(i, i + 25).map((r) => setMeta(prefix + r.id, JSON.stringify(r))));
}

/** The ref of a sticker this account has listed (or sent), or null. `docId` must be validated (parseDocId). */
async function stickerRef(acct: string, docId: string): Promise<StickerRef | null> {
  const mem = stickerRefs.get(`${acct}:${docId}`);
  if (mem) return mem;
  const raw = await getMeta(stickerDocPrefix(acct) + docId);
  if (typeof raw !== "string") return null;
  try {
    const r = JSON.parse(raw) as StickerRef;
    if (r?.id !== docId || !r.accessHash || typeof r.fileReference !== "string" || !validDc(r.dcId)) return null;
    keepRef(acct, r);
    return r;
  } catch {
    return null;
  }
}

/** Type and emoji of a sticker the account can send (it was in its picker list), or null. */
export async function stickerInfo(acct: string, docId: string): Promise<{ mime: string; emoji?: string } | null> {
  const r = await stickerRef(acct, docId);
  return r ? { mime: r.mimeType, ...(r.emoji ? { emoji: r.emoji } : {}) } : null;
}

const inputDocumentOf = (r: StickerRef) =>
  new Api.InputDocument({ id: helpers.returnBigInt(r.id), accessHash: helpers.returnBigInt(r.accessHash), fileReference: Buffer.from(r.fileReference, "base64") });

/** A fresh ref (new file reference) for a sticker: from its own set, else the recent and favorite lists. Null when gone. */
async function refreshStickerRef(client: TelegramClient, acct: string, old: StickerRef): Promise<StickerRef | null> {
  const find = (docs: Api.TypeDocument[]) => docs.map(stickerDocOf).find((s) => s?.ref.id === old.id)?.ref;
  let fresh: StickerRef | undefined;
  // Each step capped (GramJS calls have no deadline of their own), so a send or download keeps time for its retry.
  if (old.set) {
    const r = await withTimeout(
      client.invoke(new Api.messages.GetStickerSet({ stickerset: new Api.InputStickerSetID({ id: helpers.returnBigInt(old.set.id), accessHash: helpers.returnBigInt(old.set.accessHash) }), hash: 0 })),
      10_000,
      "Getting a sticker set",
    ).catch(() => null);
    if (r instanceof Api.messages.StickerSet) fresh = find(r.documents);
  }
  if (!fresh) {
    const zero = helpers.returnBigInt(0);
    const [recent, faved] = await Promise.all([
      withTimeout(client.invoke(new Api.messages.GetRecentStickers({ hash: zero })), 10_000, "Getting recent stickers").catch(() => null),
      withTimeout(client.invoke(new Api.messages.GetFavedStickers({ hash: zero })), 10_000, "Getting favorite stickers").catch(() => null),
    ]);
    fresh = find([...(recent instanceof Api.messages.RecentStickers ? recent.stickers : []), ...(faved instanceof Api.messages.FavedStickers ? faved.stickers : [])]);
  }
  if (!fresh) return null;
  await saveStickerRefs(acct, [fresh]).catch((e) => console.error("[telegram account] couldn't save a sticker:", (e as Error).message));
  return fresh;
}

/**
 * Asks Telegram for the picker's lists; `complete` is false when something was left out for now (time ran out, a flood
 * wait, a list that failed). A set Telegram refuses (a 400 such as STICKERSET_INVALID: deleted, but still listed) is
 * simply left out: asking again a minute later wouldn't bring it back.
 * GramJS calls have no deadline of their own (they wait through reconnects and short flood waits), so each one is
 * capped: a stuck one leaves its part out instead of losing the whole answer to withTelegram's timeout.
 */
async function fetchStickerLists(client: TelegramClient, ctx: Ctx): Promise<{ lists: StickerLists; refs: StickerRef[]; complete: boolean }> {
  const zero = helpers.returnBigInt(0);
  let complete = true;
  const first = <T>(p: Promise<T>, what: string) =>
    withTimeout(p, STICKER_LISTS_MS, what).catch((e: unknown) => {
      complete = false;
      console.error("[telegram account] stickers:", errCode(e));
      return e instanceof Error ? e : new Error(errCode(e));
    });
  const [recent, faved, all] = await Promise.all([
    first(client.invoke(new Api.messages.GetRecentStickers({ hash: zero })), "Getting recent stickers"),
    first(client.invoke(new Api.messages.GetFavedStickers({ hash: zero })), "Getting favorite stickers"),
    first(client.invoke(new Api.messages.GetAllStickers({ hash: zero })), "Getting sticker sets"),
  ]);
  // Nothing at all: fail (nothing is cached), rather than answer an empty picker for minutes.
  if (recent instanceof Error && faved instanceof Error && all instanceof Error) throw all;
  const refs = new Map<string, StickerRef>();
  const items = (docs: Api.TypeDocument[]) => {
    const out: StickerItem[] = [];
    const seen = new Set<string>();
    for (const d of docs) {
      const s = stickerDocOf(d);
      if (!s || seen.has(s.item.id)) continue;
      seen.add(s.item.id);
      refs.set(s.ref.id, s.ref);
      out.push(s.item);
    }
    return out;
  };
  const lists: StickerLists = {
    recent: recent instanceof Api.messages.RecentStickers ? items(recent.stickers) : [],
    faved: faved instanceof Api.messages.FavedStickers ? items(faved.stickers) : [],
    sets: [],
  };
  const installed = all instanceof Api.messages.AllStickers ? all.sets.filter((s) => !s.archived && !s.masks && !s.emojis) : [];
  const wanted = installed.slice(0, STICKER_SETS_MAX);
  // Per set: its items, "skip" when Telegram refused it for good (left out), null when not got this time.
  const got: (StickerLists["sets"][number] | "skip" | null)[] = wanted.map(() => null);
  const until = Date.now() + STICKER_SETS_MS;
  let next = 0;
  let stop = false;
  const worker = async () => {
    while (!stop && next < wanted.length && Date.now() < until && !ctx.aborted) {
      const i = next++;
      const s = wanted[i];
      try {
        const r = await withTimeout(
          client.invoke(new Api.messages.GetStickerSet({ stickerset: new Api.InputStickerSetID({ id: s.id, accessHash: s.accessHash }), hash: 0 })),
          Math.max(1_000, until - Date.now() + 3_000),
          "Getting a sticker set",
        );
        got[i] = r instanceof Api.messages.StickerSet ? { id: s.id.toString(), title: s.title, items: items(r.documents) } : "skip";
      } catch (e) {
        // A flood wait: leave the other sets for next time rather than make it longer.
        if (floodSeconds(e) != null) stop = true;
        else if ((e as { code?: unknown })?.code === 400) got[i] = "skip";
        console.error("[telegram account] sticker set:", errCode(e));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(STICKER_SETS_PARALLEL, wanted.length) }, worker));
  lists.sets = got.filter((s): s is StickerLists["sets"][number] => s !== null && s !== "skip" && s.items.length > 0);
  return { lists, refs: [...refs.values()], complete: complete && got.every((s) => s !== null) };
}

async function loadStickerLists(acct: string): Promise<StickerLists> {
  const { lists, refs, complete } = await withTelegram(acct, (client, ctx) => fetchStickerLists(client, ctx), {
    waitMs: 15_000,
    timeoutMs: 40_000,
    what: "Getting stickers from Telegram",
  });
  // Before answering: the browser asks for thumbnails right away, maybe from another instance.
  try {
    await saveStickerRefs(acct, refs);
  } catch (e) {
    // Other instances couldn't find these stickers: answer (this instance has them in memory) but don't keep the
    // list, so the next look saves them again.
    console.error("[telegram account] couldn't save stickers:", (e as Error).message);
    return lists;
  }
  const ttl = complete ? STICKER_LIST_TTL : STICKER_LIST_PARTIAL_TTL;
  await kvSet<CachedStickerLists>(stickerListKey(acct), { ...lists, until: Date.now() + ttl }, ttl).catch(() => {});
  return lists;
}

/**
 * The account's stickers for the picker, from kv when asked for in the last ~10 minutes (unless `fresh`).
 * Throws TelegramBusyError when another instance holds the account for more than ~15 s.
 * Worst case ≈ DESTROY_MS + 15 s wait + CONNECT_MS + 40 s + DESTROY_MS ≈ 90 s, plus saving the refs.
 */
export async function telegramStickers(acct: string, fresh = false): Promise<StickerLists> {
  if (!fresh) {
    const cached = await kvGet<CachedStickerLists>(stickerListKey(acct)).catch(() => undefined);
    if (cached) return { recent: cached.recent, faved: cached.faved, sets: cached.sets };
  }
  let p = stickerLoads.get(acct);
  if (!p) {
    const mine = loadStickerLists(acct);
    p = mine;
    stickerLoads.set(acct, mine);
    const done = () => {
      if (stickerLoads.get(acct) === mine) stickerLoads.delete(acct);
    };
    mine.then(done, done);
  }
  return p;
}

/**
 * Puts a sent sticker first in the cached recent list, so the picker shows it there next time. Best effort.
 * The list keeps the time it had left: sending stickers doesn't keep an old (or partial) list from being asked for again.
 */
async function noteRecentSticker(acct: string, r: StickerRef) {
  const key = stickerListKey(acct);
  const cached = await kvGet<CachedStickerLists>(key);
  const left = (cached?.until ?? 0) - Date.now();
  if (!cached || left < 5_000) return;
  const item = [...cached.recent, ...cached.faved, ...cached.sets.flatMap((s) => s.items)].find((i) => i.id === r.id) ?? { id: r.id, emoji: r.emoji ?? "", mime: r.mimeType };
  await kvSet<CachedStickerLists>(key, { ...cached, recent: [item, ...cached.recent.filter((i) => i.id !== r.id)].slice(0, 30) }, left);
}

/**
 * Removes an account's picker data on sign-out: its kept list, its stickers' refs (in meta and in this instance's
 * memory). The account id may be used again by the next sign-in ("main" always is), which must not see these.
 * (The sticker files themselves are shared by every account and stay.)
 */
async function forgetStickers(acct: string) {
  stickerLoads.delete(acct);
  for (const k of [...stickerRefs.keys()]) if (k.startsWith(`${acct}:`)) stickerRefs.delete(k);
  await kvDel(stickerListKey(acct)).catch(() => {});
  await deleteMeta(stickerDocPrefix(acct), true);
}

/**
 * A sticker's file (for the picker's thumbnails), downloaded with the account's connection by its stored ref.
 * Null when Telegram no longer has it; "no-ref" when the account has no ref for it here (never listed, or its save
 * failed: not worth remembering, the next look may find it). Throws like downloadMessageMedia.
 */
export async function downloadStickerFile(acct: string, docId: string): Promise<{ data: Buffer; mime: string; name: string } | null | "too-large" | "no-ref"> {
  const ref = await stickerRef(acct, docId);
  if (!ref) return "no-ref";
  if (ref.size && ref.size > MAX_UPLOAD_BYTES) return "too-large";
  const get = (client: TelegramClient, r: StickerRef) =>
    client.downloadFile(
      new Api.InputDocumentFileLocation({ id: helpers.returnBigInt(r.id), accessHash: helpers.returnBigInt(r.accessHash), fileReference: Buffer.from(r.fileReference, "base64"), thumbSize: "" }),
      // Stickers are small (≤ 512 KB): one request each.
      { dcId: r.dcId, partSizeKb: 512 },
    );
  return withTelegram(
    acct,
    async (client) => {
      let r = ref;
      let data: string | Buffer | undefined;
      try {
        data = await get(client, r);
      } catch (e) {
        if (!isFileRefError(e)) throw e;
        const fresh = await refreshStickerRef(client, acct, r);
        if (!fresh) return null;
        r = fresh;
        data = await get(client, r);
      }
      if (!Buffer.isBuffer(data) || !data.length) return null;
      return { data, mime: r.mimeType, name: `sticker-${docId}.${stickerExt(r.mimeType)}` };
    },
    { waitMs: 20_000, timeoutMs: 60_000, what: "Downloading from Telegram" },
  );
}

/** Where the picker's copy of a sticker is served (stored once under media/tg/stickers/<document id>, like received ones). */
export const stickerFileUrl = (acct: string, docId: string) => `/api/telegram/stickers/file?id=${docId}${acctParam(acct)}`;

/**
 * The attachment of a sticker we send: while sending it points at the picker's copy; once Telegram gave the message
 * (`externalId` "<peer>:<message>") at the message's file, as received stickers do. Both are the same stored file.
 */
export function sentStickerAttachment(acct: string, s: { id: string; mime?: string; emoji?: string }, externalId?: string): Attachment {
  const msg = /^(-?\d+):(\d+)$/.exec(externalId ?? "");
  return {
    kind: "sticker",
    url: msg ? `${telegramMediaUrl(acct, msg[1], msg[2])}&sticker=${s.id}` : stickerFileUrl(acct, s.id),
    label: `${s.emoji ?? ""} Sticker`.trim(),
    ...(s.mime ? { mime: s.mime } : {}),
    ...(s.emoji ? { emoji: s.emoji } : {}),
  };
}

/**
 * Sends a sticker (one the account listed in its picker) from your account. Returns "<peer>:<message id>" like the
 * other sends. On FILE_REFERENCE_EXPIRED the reference is refreshed and the send tried once more.
 */
export async function sendTelegramUserSticker(acct: string, peerId: string, docId: string): Promise<string> {
  const ref = await stickerRef(acct, docId);
  if (!ref) throw new Error(platform.tgStickerGone.en);
  // Set as soon as Telegram took it: whatever happens after (a slow extra step, the call's timeout), it was sent.
  let sent: string | undefined;
  let sentRef = ref;
  try {
    await withTelegram(
      acct,
      async (client) => {
        const peer = await resolvePeer(client, acct, peerId);
        const send = async (r: StickerRef) => {
          const request = new Api.messages.SendMedia({ peer, media: new Api.InputMediaDocument({ id: inputDocumentOf(r) }), message: "", randomId: helpers.generateRandomBigInt() });
          const result = await client.invoke(request);
          const m = client._getResponseMessage(request, result, peer);
          if (m instanceof Api.Message) return m.id;
          // Not matched by its random id: the new message in the answer that is this sticker.
          const updates = result instanceof Api.Updates || result instanceof Api.UpdatesCombined ? result.updates : [];
          for (const u of updates) {
            if ((u instanceof Api.UpdateNewMessage || u instanceof Api.UpdateNewChannelMessage) && u.message instanceof Api.Message && u.message.out) {
              const media = u.message.media;
              if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document && media.document.id.toString() === r.id) return u.message.id;
            }
          }
          throw new Error(platform.tgStickerNoId.en);
        };
        let r = ref;
        let id: number;
        try {
          id = await send(r);
        } catch (e) {
          if (!isFileRefError(e)) throw e;
          const fresh = await refreshStickerRef(client, acct, r);
          if (!fresh) throw new Error(platform.tgStickerGone.en);
          r = fresh;
          id = await send(r);
        }
        sent = `${peerId}:${id}`;
        sentRef = r;
        // As Telegram's apps do: it shows first in the account's recently used stickers (also in the picker here).
        // Capped: GramJS may wait through a reconnect or a flood wait, and the sticker is already sent.
        await withTimeout(client.invoke(new Api.messages.SaveRecentSticker({ id: inputDocumentOf(r), unsave: false })), 5_000, "Saving a recent sticker").catch(() => {});
      },
      // Room for a refreshed file reference (its set, else the recent and favorite lists) and a second send.
      { timeoutMs: 50_000, what: "Sending to Telegram" },
    );
  } catch (e) {
    if (sent === undefined) throw e;
    console.error("[telegram account] after sending a sticker:", errCode(e));
  }
  if (sent === undefined) throw new Error(platform.tgStickerNoId.en);
  await withTimeout(noteRecentSticker(acct, sentRef), 5_000, "Noting a recent sticker").catch(() => {});
  return sent;
}

/**
 * Your own Telegram profile (name, @username, bio, big photo), or null when not connected.
 * GramJS calls have no deadline of their own (they wait through reconnects and short flood waits),
 * so each step is capped. Bio and photo are best effort: a failure there leaves them out.
 */
export async function telegramProfile(acct: string): Promise<{ name: string; username?: string; bio?: string; photo?: Buffer } | null> {
  if (!(await hasSession(acct))) return null;
  return withTelegram(
    acct,
    async (client) => {
      const me = (await withTimeout(client.getMe(), 10_000, "Reading your Telegram account")) as Api.User;
      const full = await withTimeout(client.invoke(new Api.users.GetFullUser({ id: "me" })), 8_000, "Reading your bio").catch(() => null);
      let photo: Buffer | undefined;
      if (me.photo && !(me.photo instanceof Api.UserProfilePhotoEmpty)) {
        const data = await withTimeout(client.downloadProfilePhoto(me, { isBig: true }), 12_000, "Downloading your photo").catch(() => undefined);
        if (Buffer.isBuffer(data) && data.length) photo = data;
      }
      return {
        name: [me.firstName, me.lastName].filter(Boolean).join(" ") || me.username || "",
        username: me.username ?? undefined,
        bio: full?.fullUser.about || undefined,
        photo,
      };
    },
    { timeoutMs: 35_000, what: "Reading your Telegram profile" },
  );
}

/* ---------- account ---------- */

/**
 * Signs the app out of one Telegram account, then removes that account's chats here.
 * Nothing is removed unless Telegram took the sign-out or the session is already gone: if another
 * instance is busy with the account, or Telegram can't be reached, this throws and the user tries again.
 */
export async function logoutTelegramUser(acct: string): Promise<void> {
  const K = tgKeys(acct);
  if (telegramUserAvailable() && (await hasSession(acct))) {
    try {
      await withTelegram(
        acct,
        async (client) => {
          await client.invoke(new Api.auth.LogOut());
          // Removed while we still hold the account, so no sync can start with it any more.
          await deleteMeta(K.session);
        },
        { waitMs: 25_000, timeoutMs: 10_000, what: "Signing out" },
      );
    } catch (e) {
      if (e instanceof LeaseBusyError) throw new TelegramBusyError(platform.tgBusySignOut.en);
      // A session Telegram already ended was removed by noteError: nothing left to sign out.
      if (await hasSession(acct)) {
        console.error(`[telegram account ${acct}] sign-out failed:`, errWhere(e));
        throw new Error(platform.tgCantReachSignOut.en);
      }
    }
  }
  // End the live hold and let the message being stored finish first, or it would bring a chat back after
  // the ones below are removed (queued ones are skipped once it's stopping; each is capped at LIVE_MSG_MS).
  const L = liveBy[acct];
  if (L) {
    L.stopping = true;
    L.wake();
    await withTimeout(L.queue, LIVE_MSG_MS + 5_000, "Stopping live updates").catch(() => {});
  }
  await Promise.all([K.session, K.me, K.uid, K.owner, K.connectedAt, K.error, K.syncLast, K.syncError, K.folders, K.foldersAt, K.muteDefaults].map((k) => deleteMeta(k)));
  for (const conv of await listConversations()) if (conv.platform === "telegram" && conv.source === "user" && accountOf(conv) === acct) await deleteConversation(conv.id);
  for (const prefix of [K.hist, K.peer, K.top, K.readPending, K.want]) await deleteMeta(prefix, true);
  await forgetStickers(acct);
  if (acct !== MAIN) await lockLogin(async () => saveAccounts((await listAccounts()).filter((a) => a !== acct)));
  await publish({ type: "reset" });
}

type TelegramAccountStatus = TelegramAccount;

type AppStatusTelegramUser = PlatformStatus & {
  available: boolean;
  login: TelegramLoginState;
  ownerId?: string;
  lastSync?: number;
  syncError?: string;
  /** Some account's new messages arrive live (see touchTelegramLive). */
  live: boolean;
  accounts: TelegramAccountStatus[];
};

async function accountStatus(acct: string): Promise<TelegramAccountStatus> {
  const K = tgKeys(acct);
  const [session, me, error, ownerId, lastSync, syncError, connectedAt] = await Promise.all([K.session, K.me, K.error, K.owner, K.syncLast, K.syncError, K.connectedAt].map((k) => getMeta(k)));
  const connected = Boolean(session);
  return {
    id: acct,
    name: me as string | undefined,
    connected,
    // This process's live connection (one machine only; never on Vercel).
    live: connected && Boolean(liveBy[acct]?.active),
    error: connected ? undefined : (error as string | undefined),
    ownerId: ownerId as string | undefined,
    connectedAt: connectedAt ? Number(connectedAt) : undefined,
    lastSync: lastSync as number | undefined,
    syncError: connected ? (syncError as string | undefined) : undefined,
  };
}

/**
 * Read from the store, plus whether this process holds a live connection (one machine only). The top-level
 * fields sum up the accounts (connected if any is); `accounts` lists each one that is signed in or needs signing in again.
 * `viewerId`: whose sign-in is shown. `include`: only these accounts (a member sees just their own).
 */
export async function telegramUserStatus(viewerId: string, include: (a: TelegramAccount) => boolean = () => true): Promise<AppStatusTelegramUser> {
  const available = telegramUserAvailable();
  const [all, login] = await Promise.all([listAccounts().then((ids) => Promise.all(ids.map(accountStatus))), readLogin(viewerId).then(publicLogin)]);
  // "main" with no session and no error is just an empty slot.
  const accounts = available ? all.filter((a) => (a.connected || a.error || a.id !== MAIN) && include(a)) : [];
  const signedIn = accounts.filter((a) => a.connected);
  const first = signedIn[0];
  return {
    available,
    configured: signedIn.length > 0,
    connected: signedIn.length > 0,
    account: signedIn.map((a) => a.name).filter(Boolean).join(", ") || undefined,
    mode: "account",
    error: signedIn.length ? undefined : accounts.find((a) => a.error)?.error,
    login,
    ownerId: first?.ownerId,
    lastSync: first?.lastSync,
    syncError: first?.syncError,
    live: accounts.some((a) => a.live),
    accounts,
  };
}

/* ---------- sign-in ---------- */

/*
 * Each step is its own request, possibly on another instance, so the progress is kept in the shared
 * store (kv "tg.login:<app user>", 10 minutes; each app user has their own sign-in, so one person's QR
 * code or code step is never shown to or finished by another): the not-yet-signed-in session (sealed), phoneCodeHash, QR token…
 * Each request reconnects with that session, does one step and disconnects.
 * Sign-in doesn't take the "telegram" lease: it's a different key, not yet authorized.
 * Worst case of one step ≈ CONNECT_MS + 30 s + DESTROY_MS + a few store calls ≈ 60 s.
 */

const loginKey = (owner: string) => `tg.login:${owner}`;
const LOGIN_TTL = 10 * 60_000;
/** kv: a QR check of this user's sign-in ran recently (each check is a fresh connection). */
const loginCheck = (owner: string) => `tg.login.check:${owner}`;
const QR_CHECK_EVERY = 3_000;

interface LoginDoc {
  /** Changes on every start, so a cancelled or restarted sign-in's late results are dropped. */
  run: string;
  step: "qr" | "code" | "password" | "error" | "done";
  method: "qr" | "phone";
  phone?: string;
  /** Sealed StringSession of the sign-in connection. */
  session: string;
  phoneCodeHash?: string;
  /** base64url */
  qrToken?: string;
  qrExpires?: number;
  passwordHint?: string;
  error?: string;
  /** The app user signing in: the account's owner once sign-in succeeds. */
  ownerId: string;
  /** Display name, once signed in. */
  me?: string;
  /** Telegram user id, once signed in. */
  uid?: string;
}

const readLogin = (owner: string) => kvGet<LoginDoc>(loginKey(owner));

/**
 * Runs a read-check-write of the sign-in progress as one step across instances (a short lock), so a
 * cancel or restart can't be overwritten or undone by an older step finishing at the same moment.
 */
async function lockLogin<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await withLease("telegram-login-doc", fn, { ttlMs: 15_000, waitMs: 10_000, owner: randomUUID() });
  } catch (e) {
    if (e instanceof LeaseBusyError) throw new Error(platform.tgSignInBusy.en);
    throw e;
  }
}

/** Saves the sign-in progress unless it was cancelled or restarted meanwhile. */
function writeLogin(doc: LoginDoc): Promise<boolean> {
  return lockLogin(async () => {
    if ((await readLogin(doc.ownerId))?.run !== doc.run) return false;
    await kvSet(loginKey(doc.ownerId), doc, LOGIN_TTL);
    return true;
  });
}

async function publicLogin(doc: LoginDoc | undefined): Promise<TelegramLoginState> {
  if (!doc) return { step: "idle" };
  const s: TelegramLoginState = { step: doc.step, method: doc.method, phone: doc.phone, passwordHint: doc.passwordHint, error: doc.error };
  if (doc.step === "qr" && doc.qrToken) {
    s.qrSvg = await QRCode.toString(`tg://login?token=${doc.qrToken}`, { type: "svg", margin: 1 });
    s.qrExpires = doc.qrExpires;
  }
  return s;
}

const sessionOf = (client: TelegramClient) => seal(client.session.save() as unknown as string);
const b64 = (b: Buffer) => Buffer.from(b).toString("base64url");

/** Connects with a sign-in session (empty = a new key), runs one step, always disconnects. */
async function withLoginClient<T>(sealed: string | undefined, fn: (client: TelegramClient) => Promise<T>): Promise<T> {
  const session = sealed ? unseal(sealed) : "";
  if (session == null) throw new Error(platform.tgSignInExpired.en);
  const client = newClient(session);
  try {
    await withTimeout(client.connect(), CONNECT_MS, "Connecting to Telegram");
    return await withTimeout(fn(client), 30_000, "Telegram sign-in");
  } finally {
    await destroyQuietly(client);
  }
}

const exportToken = (client: TelegramClient) => client.invoke(new Api.auth.ExportLoginToken({ apiId: apiId(), apiHash: apiHash(), exceptIds: [] }));

/** Telegram accepted the sign-in: note who we are. The session is saved by complete(), once disconnected. */
async function signedIn(client: TelegramClient, doc: LoginDoc, auth: Api.auth.TypeAuthorization): Promise<LoginDoc> {
  // Never sign up (GramJS would register a new account here with a made-up name).
  if (auth instanceof Api.auth.AuthorizationSignUpRequired) return { ...doc, step: "error", error: FRIENDLY.PHONE_NUMBER_UNOCCUPIED };
  const me = (await client.getMe()) as Api.User;
  const name = [me.firstName, me.lastName].filter(Boolean).join(" ") + (me.username ? ` (@${me.username})` : me.phone ? ` (+${me.phone})` : "");
  return { ...doc, step: "done", session: sessionOf(client), me: name, uid: me.id?.toString(), error: undefined };
}

/** What a failed step leads to: the password step, another try, or the end of this sign-in. */
async function afterError(client: TelegramClient, doc: LoginDoc, err: unknown): Promise<LoginDoc> {
  const code = errCode(err);
  if (code === "SESSION_PASSWORD_NEEDED") {
    const pw = await client.invoke(new Api.account.GetPassword());
    // Saved after any data center switch: the password step must use the same key.
    return { ...doc, step: "password", session: sessionOf(client), passwordHint: pw.hint || undefined, error: undefined };
  }
  // Wrong code/password, or not a Telegram answer at all (network): stay on this step and try again.
  if (RETRY.has(code) || !(err as { errorMessage?: string })?.errorMessage) return { ...doc, error: friendly(err) };
  return { ...doc, step: "error", error: friendly(err) };
}

/**
 * Which account a finished sign-in becomes: the one already signed in as this Telegram user (its session
 * is replaced, so its chats stay; `existing`), else "main" if that slot is free and clean, else a new account.
 * Runs under lockLogin.
 */
async function targetAccount(uid: string | undefined): Promise<{ acct: string; existing: boolean }> {
  const all = await listAccounts();
  if (uid) {
    const uids = await Promise.all(all.map((a) => getMeta(tgKeys(a).uid)));
    const same = all.find((_, i) => uids[i] != null && String(uids[i]) === uid);
    if (same) return { acct: same, existing: true };
  }
  // "main" is only ever given out once: what a signed-out main account leaves behind (cached media,
  // logged events, a half-finished clean-up) has main's keys, so a later owner of the slot would get it.
  if (!(await mainUsed())) return { acct: MAIN, existing: false };
  let id: string;
  do id = randomBytes(4).toString("hex");
  while (all.includes(id));
  await saveAccounts([...all, id]);
  return { acct: id, existing: false };
}

/** Meta flag: the "main" account slot has been signed in to at least once. */
const MAIN_USED = "tg.main.used";

/** Whether "main" was ever used. Data from before the flag: any trace of a main account counts. */
async function mainUsed(): Promise<boolean> {
  if (await getMeta(MAIN_USED)) return true;
  const M = tgKeys(MAIN);
  const traces = await Promise.all([M.session, M.error, M.uid, M.me, M.owner].map((k) => getMeta(k)));
  // Media cached for main lies directly under media/tg/ (other accounts' files are in a subfolder).
  const media = "tg.media.info:media/tg/";
  const used = traces.some((v) => v != null && v !== "") || Object.keys(await metaWithPrefix(media)).some((k) => !k.slice(media.length).includes("/"));
  if (used) await setMeta(MAIN_USED, 1);
  return used;
}

/**
 * Gives accounts connected before owners were recorded to `ownerId` (see lib/ownership.ts). Under the
 * sign-in lock, with each owner read fresh, so an owner set by a sign-in at the same moment is never replaced.
 */
export async function backfillTelegramOwners(ownerId: string): Promise<void> {
  await lockLogin(async () => {
    for (const acct of await listAccounts()) {
      const K = tgKeys(acct);
      const [owner, session, uid, me, error] = await Promise.all([K.owner, K.session, K.uid, K.me, K.error].map((k) => getMeta(k)));
      if (owner) continue;
      // An unused "main" slot has no chats; it gets an owner when someone signs in to it.
      if (!session && uid == null && !me && !error) continue;
      await setMeta(K.owner, ownerId);
    }
  });
}

const TAKEN = platform.tgTaken.en;

/** Stores the new session (after its sign-in connection is closed) and ends the sign-in. */
async function complete(doc: LoginDoc): Promise<TelegramLoginState> {
  const acct = await lockLogin(async () => {
    if ((await readLogin(doc.ownerId))?.run !== doc.run) return null; // cancelled or restarted meanwhile
    const { acct: a, existing } = await targetAccount(doc.uid);
    const K = tgKeys(a);
    // Each account belongs to the person who connected it: a member can't take over someone else's.
    // An admin may renew it (e.g. after Telegram ended its session), but it stays with its owner.
    const owner = existing ? ((await getMeta(K.owner)) as string | undefined) : undefined;
    // An owner whose user was deleted counts as none: whoever signs in to it now becomes its owner.
    const taken = Boolean(owner && owner !== doc.ownerId && (await getUser(owner)));
    if (taken && (await getUser(doc.ownerId))?.role !== "admin") {
      await kvSet(loginKey(doc.ownerId), { ...doc, step: "error", error: TAKEN, session: "" } satisfies LoginDoc, LOGIN_TTL);
      return "taken" as const;
    }
    if (a === MAIN) await setMeta(MAIN_USED, 1);
    await setMeta(K.session, doc.session);
    if (!taken) await setMeta(K.owner, doc.ownerId);
    await setMeta(K.connectedAt, Date.now());
    if (doc.me) await setMeta(K.me, doc.me);
    if (doc.uid) await setMeta(K.uid, doc.uid);
    // A fresh start: the first sync runs at the next inbox poll and has inboxes reload.
    await Promise.all([deleteMeta(K.error), deleteMeta(K.syncLast), deleteMeta(K.syncError), kvDel(K.syncMark), kvDel(K.flood), kvDel(loginKey(doc.ownerId))]);
    return a;
  });
  if (acct === "taken") {
    // The new session isn't kept: end it, so it doesn't stay listed under Devices in that person's Telegram.
    await withTimeout(
      withLoginClient(doc.session, (client) => client.invoke(new Api.auth.LogOut())),
      20_000,
      "Ending the refused sign-in",
    ).catch((e) => console.error("[telegram account] couldn't end a refused sign-in:", errWhere(e)));
    return publicLogin(await readLogin(doc.ownerId));
  }
  if (!acct) return publicLogin(await readLogin(doc.ownerId));
  syncTriedBy[acct] = 0;
  console.log(`[telegram account ${acct}] connected as`, doc.me);
  return { step: "done" };
}

/** Saves the next step (or completes the sign-in) and returns what the page shows. */
async function advance(next: LoginDoc): Promise<TelegramLoginState> {
  if (next.step === "done") return complete(next);
  if (!(await writeLogin(next))) return publicLogin(await readLogin(next.ownerId));
  return publicLogin(next);
}

/**
 * This app user's current sign-in step. While a QR code is shown, also checks (at most every few seconds)
 * whether it was scanned. Returns step "done" once signed in.
 */
export async function loginState(owner: string): Promise<TelegramLoginState> {
  const doc = await readLogin(owner);
  if (doc?.step !== "qr" || (await kvIncr(loginCheck(owner), QR_CHECK_EVERY)) !== 1) return publicLogin(doc);
  // One check at a time across instances (they'd share the sign-in key and may switch its data center).
  const r = await tryWithLease(`telegram-login:${owner}`, () => checkQr(doc), 45_000);
  return r.ran ? r.value : publicLogin(doc);
}

async function checkQr(doc: LoginDoc): Promise<TelegramLoginState> {
  const next = await withLoginClient(doc.session, async (client): Promise<LoginDoc> => {
    try {
      let r = await exportToken(client);
      if (r instanceof Api.auth.LoginTokenMigrateTo) {
        // Scanned, but the account lives on another data center: move there (a new key) and finish.
        await client._switchDC(r.dcId);
        r = await client.invoke(new Api.auth.ImportLoginToken({ token: r.token }));
      }
      if (r instanceof Api.auth.LoginTokenSuccess) return await signedIn(client, doc, r.authorization);
      if (r instanceof Api.auth.LoginToken) {
        // Keep showing the current code while it's valid: the phone may be scanning it right now.
        if (doc.qrToken && (doc.qrExpires ?? 0) - Date.now() > 10_000) return doc;
        return { ...doc, qrToken: b64(r.token), qrExpires: r.expires * 1000, error: undefined };
      }
      return doc;
    } catch (e) {
      return afterError(client, doc, e);
    }
  }).catch((e): LoginDoc => {
    console.error("[telegram account] QR check failed:", errWhere(e));
    return { ...doc, error: friendly(e) };
  });
  if (next === doc) return publicLogin(doc);
  return advance(next);
}

/** ownerId: the app user signing in; recorded as the account's owner once sign-in succeeds. */
export async function beginLogin(method: "qr" | "phone", phone: string | undefined, ownerId: string): Promise<TelegramLoginState> {
  if (!telegramUserAvailable()) throw new Error(platform.tgApiNotSet.en);
  if (method === "phone" && !/^\+?[\d\s()-]{6,20}$/.test(phone ?? "")) throw new Error(FRIENDLY.PHONE_NUMBER_INVALID);
  // Ends any earlier attempt: its late results no longer match a stored run.
  await lockLogin(() => kvDel(loginKey(ownerId)));
  const run = randomUUID();
  const cleanPhone = phone?.replace(/[\s()-]/g, "");
  const doc = await withLoginClient(undefined, async (client): Promise<LoginDoc> => {
    const base = { run, method, phone: method === "phone" ? cleanPhone : undefined, ownerId };
    if (method === "qr") {
      const t = await exportToken(client);
      if (!(t instanceof Api.auth.LoginToken)) throw new Error(platform.tgUnexpected.en);
      return { ...base, step: "qr", session: sessionOf(client), qrToken: b64(t.token), qrExpires: t.expires * 1000 };
    }
    // invoke moves to the phone's data center by itself (PHONE_MIGRATE); the session is saved after that.
    const sent = await client.invoke(new Api.auth.SendCode({ phoneNumber: cleanPhone!, apiId: apiId(), apiHash: apiHash(), settings: new Api.CodeSettings({}) }));
    if (!(sent instanceof Api.auth.SentCode)) throw new Error(platform.tgUnexpected.en);
    return { ...base, step: "code", session: sessionOf(client), phoneCodeHash: sent.phoneCodeHash };
  }).catch((e) => {
    console.error("[telegram account] sign-in start failed:", errWhere(e));
    throw new Error(friendly(e));
  });
  await lockLogin(() => kvSet(loginKey(ownerId), doc, LOGIN_TTL));
  return publicLogin(doc);
}

export async function submitLogin(owner: string, kind: "code" | "password", value: string): Promise<TelegramLoginState> {
  const doc = await readLogin(owner);
  if (!doc || doc.step !== kind) throw new Error(platform.tgNotWaiting.en);
  const next = await withLoginClient(doc.session, async (client): Promise<LoginDoc> => {
    try {
      const auth =
        kind === "code"
          ? await client.invoke(new Api.auth.SignIn({ phoneNumber: doc.phone!, phoneCodeHash: doc.phoneCodeHash!, phoneCode: value.trim() }))
          : // The password challenge is single-use, so it's fetched in the same request that answers it.
            await client.invoke(new Api.auth.CheckPassword({ password: await srp.computeCheck(await client.invoke(new Api.account.GetPassword()), value) }));
      return await signedIn(client, doc, auth);
    } catch (e) {
      return afterError(client, doc, e);
    }
  }).catch((e): LoginDoc => {
    // Couldn't reach Telegram: stay on this step so it can be tried again.
    console.error("[telegram account] sign-in step failed:", errWhere(e));
    return { ...doc, error: friendly(e) };
  });
  return advance(next);
}

export async function cancelLogin(owner: string): Promise<TelegramLoginState> {
  await lockLogin(() => kvDel(loginKey(owner)));
  return { step: "idle" };
}
