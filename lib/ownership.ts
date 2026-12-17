import { randomUUID } from "node:crypto";
import { backfillPageOwners, listPages } from "./platforms/messenger";
import { LeaseBusyError, withLease } from "./lock";
import { backfillTelegramOwners, listAccounts } from "./platforms/telegram-user";
import { getMeta, listUsers, setMeta } from "./store";
import { tgKeys } from "./tg-accounts";
import { APP_OWNER, canSeeOwner, ownerOf, type OwnerMaps } from "./owner-of";
import type { Conversation, SessionUser } from "./types";
import { server } from "./i18n/server";
import { trs } from "./i18n/server-lang";

/*
 * The one visibility rule for chats (see lib/owner-of.ts for who owns what). Every route that returns
 * or acts on chats, their messages or their files checks it; a chat the user can't see answers 404.
 */

export type Viewer = Pick<SessionUser, "id" | "role">;

/** Meta key: owners missing on older data were given to the first admin (once). */
const BACKFILL_KEY = "owners.backfilled";
/** Meta key: who got those owners. Files sent before uploads recorded their chat are theirs too. */
const LEGACY_OWNER_KEY = "owners.legacy";
/** Owner maps are small; each instance keeps them this long, so a request reads them once at most. */
const CACHE_MS = 3_000;
/** How old maps may be when a chat they don't know asks for them to be read again. */
const FRESH_MS = 300;

const g = globalThis as unknown as { __owners?: { at: number; maps: Promise<OwnerMaps> }; __ownersBackfilled?: boolean; __legacyOwner?: string };

/** Drop this instance's cached owners, after an account or Page was connected or removed. */
export function forgetOwners() {
  g.__owners = undefined;
}

/**
 * Accounts and Pages connected before owners were recorded have none: they go to the oldest admin, so a
 * single-admin setup looks exactly as before. Runs once (meta flag); never replaces an owner.
 */
async function backfillOwners() {
  if (g.__ownersBackfilled) return;
  if (await getMeta(BACKFILL_KEY)) {
    g.__ownersBackfilled = true;
    return;
  }
  // One instance at a time (others wait, then find it done); the owner writes themselves also take the
  // locks a sign-in or a Facebook login uses, so an owner set at the same moment is never replaced.
  await withLease(
    "owners-backfill",
    async () => {
      if (await getMeta(BACKFILL_KEY)) return;
      const admin = await firstAdmin();
      if (!admin) return; // no one to give them to yet: try again later
      await backfillTelegramOwners(admin.id);
      await backfillPageOwners(admin.id);
      await setMeta(LEGACY_OWNER_KEY, admin.id);
      await setMeta(BACKFILL_KEY, Date.now());
    },
    { ttlMs: 30_000, waitMs: 15_000, owner: randomUUID() },
  ).catch((e) => {
    // Still running elsewhere: go on with the owners as they are; a later request finds it done.
    if (!(e instanceof LeaseBusyError)) throw e;
  });
  if (await getMeta(BACKFILL_KEY)) g.__ownersBackfilled = true;
}

/** Users come oldest first. One without a role yet would get one as in migrateRoles (the oldest is the admin). */
async function firstAdmin() {
  const users = await listUsers();
  return users.find((u, i) => (u.role ?? (i === 0 ? "admin" : "member")) === "admin");
}

/** Who owns files sent before uploads recorded their chat and sender (the backfill's admin). */
export async function legacyFilesOwner(): Promise<string | undefined> {
  if (g.__legacyOwner) return g.__legacyOwner;
  await ownerMaps(); // runs the backfill if it hasn't run yet
  let id = await getMeta(LEGACY_OWNER_KEY);
  // A backfill that ran before this was recorded: the first admin, as it chose then.
  if (!id && (await getMeta(BACKFILL_KEY))) {
    id = (await firstAdmin())?.id;
    if (id) await setMeta(LEGACY_OWNER_KEY, id);
  }
  if (typeof id === "string" && id) g.__legacyOwner = id;
  return g.__legacyOwner;
}

async function readOwners(): Promise<OwnerMaps> {
  await backfillOwners();
  const [accts, pages] = await Promise.all([listAccounts(), listPages()]);
  const owners = await Promise.all(accts.map((a) => getMeta(tgKeys(a).owner)));
  const tg: Record<string, string> = {};
  accts.forEach((a, i) => {
    const o = owners[i];
    if (typeof o === "string" && o) tg[a] = o;
  });
  const byPage: Record<string, string> = {};
  for (const p of pages) if (p.connectedBy) byPage[p.id] = p.connectedBy;
  return { tg, pages: byPage };
}

/**
 * Who owns each Telegram account and Facebook Page (also runs the one-time backfill).
 * `fresh`: read again unless just read (another instance may have connected an account or Page since).
 */
export function ownerMaps(fresh = false): Promise<OwnerMaps> {
  const c = g.__owners;
  if (c && Date.now() - c.at < (fresh ? FRESH_MS : CACHE_MS)) return c.maps;
  const maps = readOwners();
  g.__owners = { at: Date.now(), maps };
  maps.catch(() => {
    if (g.__owners?.maps === maps) g.__owners = undefined;
  });
  return maps;
}

/** A Telegram-account or Page chat whose account or Page isn't in the maps: they may predate its connection. */
function unknownOwner(c: Conversation, m: OwnerMaps): boolean {
  if (c.demo || ownerOf(c, m) !== APP_OWNER) return false;
  return (c.platform === "telegram" && c.source === "user") || (c.platform === "messenger" && Boolean(c.accountId));
}

/**
 * A test for many chats at once (the owner maps are read once). Pass the chats about to be tested: if one
 * belongs to an account or Page these maps don't know yet (just connected on another instance), they're
 * read again first, so a member doesn't miss its first chats.
 */
export async function visibleTo(viewer: Viewer, convs: Conversation[] = []): Promise<(c: Conversation) => boolean> {
  let m = await ownerMaps();
  if (viewer.role !== "admin" && convs.some((c) => unknownOwner(c, m))) m = await ownerMaps(true);
  return (c) => canSeeOwner(viewer, ownerOf(c, m));
}

export async function canSee(viewer: Viewer, c: Conversation): Promise<boolean> {
  return (await visibleTo(viewer, [c]))(c);
}

/** Whether the viewer may see and manage this Telegram account (its owner, or an admin). */
export async function ownsTelegramAccount(viewer: Viewer, acct: string): Promise<boolean> {
  if (viewer.role === "admin") return true;
  return (await ownerMaps()).tg[acct] === viewer.id;
}

/** Whether the viewer may see and manage this Facebook Page (its owner, or an admin). */
export async function ownsPage(viewer: Viewer, pageId: string): Promise<boolean> {
  if (viewer.role === "admin") return true;
  return (await ownerMaps()).pages[pageId] === viewer.id;
}

export const notFound = async () => Response.json({ error: await trs(server.notFound) }, { status: 404 });
