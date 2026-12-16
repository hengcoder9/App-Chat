import crypto from "node:crypto";
import { after } from "next/server";
import { publish } from "../events";
import { ingest } from "../ingest";
import { seal, unseal } from "../secure";
import { withLease } from "../lock";
import { deleteConversation, getConversation, getMeta, isTransientError, listConversations, listUsers, setMeta } from "../store";
import type { Attachment, FacebookPage, FacebookPageInfo, MessengerSetup, PlatformStatus } from "../types";
import { attachmentKind, type OutgoingFile } from "../uploads";
import { cfg } from "../config";
import { fbAvatarUrl } from "../fb-avatars";

/*
 * Facebook Messenger Platform adapter: messages sent to Facebook Pages you manage.
 * https://developers.facebook.com/docs/messenger-platform
 *
 * Connect Pages with "Continue with Facebook" (OAuth, needs MESSENGER_APP_ID + MESSENGER_APP_SECRET)
 * or with a single MESSENGER_PAGE_ACCESS_TOKEN. Meta has no API for personal Messenger inboxes.
 */

const GRAPH_VERSION = () => cfg("MESSENGER_GRAPH_VERSION") || "v23.0";
const graph = () => `https://graph.facebook.com/${GRAPH_VERSION()}`;
const envToken = () => cfg("MESSENGER_PAGE_ACCESS_TOKEN");
const appId = () => cfg("MESSENGER_APP_ID");
const appSecret = () => cfg("MESSENGER_APP_SECRET");

export const oauthAvailable = () => Boolean(appId() && appSecret());

/* ---------- connected Pages (stored encrypted) ---------- */

const PAGES_KEY = "messenger.pages";

export async function listPages(): Promise<FacebookPage[]> {
  try {
    return JSON.parse(((await getMeta(PAGES_KEY)) as string) || "[]") as FacebookPage[];
  } catch {
    return [];
  }
}

/**
 * Reads the Pages, changes them and saves them as one step across instances (a short lock), so two
 * changes at the same moment (a login, a check, the owners backfill) can't undo each other.
 * `change` returns the new list, or null to leave it as it is.
 */
async function editPages<T>(change: (pages: FacebookPage[]) => { pages: FacebookPage[] | null; result: T }): Promise<T> {
  return withLease(
    "messenger-pages",
    async () => {
      const { pages, result } = change(await listPages());
      if (pages) {
        await setMeta(PAGES_KEY, JSON.stringify(pages));
        g.__fbStatus = undefined;
      }
      return result;
    },
    { ttlMs: 15_000, waitMs: 10_000, owner: crypto.randomUUID() },
  );
}

/** Changes one Page's record, read fresh so a change to another Page made meanwhile isn't undone. */
async function updatePage(pageId: string, patch: Partial<FacebookPage>) {
  await editPages((pages) => {
    const i = pages.findIndex((p) => p.id === pageId);
    if (i < 0) return { pages: null, result: undefined };
    pages[i] = { ...pages[i], ...patch };
    return { pages, result: undefined };
  });
}

/** Token for a Page: a Page connected with Facebook Login, else MESSENGER_PAGE_ACCESS_TOKEN. */
async function tokenFor(pageId?: string): Promise<string> {
  const pages = await listPages();
  const page = (pageId && pages.find((p) => p.id === pageId)) || (!envToken() ? pages[0] : undefined);
  return (page && unseal(page.token)) || envToken();
}

export const messengerConfigured = async () => Boolean(envToken() || (await listPages()).length);

/** A Graph API error, with Facebook's error code (190: the access token is no longer valid). */
export class FacebookError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "FacebookError";
  }
}

type GraphError = { error?: { message: string; code?: number } };

async function answer<T>(r: Response): Promise<T> {
  const j = (await r.json().catch(() => ({}))) as T & GraphError;
  if (!r.ok || j.error) throw new FacebookError(`Facebook: ${j.error?.message ?? r.status}`, j.error?.code);
  return j;
}

const gget = async <T>(path: string, params: Record<string, string>): Promise<T> => answer<T>(await fetch(`${graph()}/${path}?${new URLSearchParams(params)}`));

async function gpost<T>(path: string, token: string, body: unknown, method = "POST"): Promise<T> {
  const r = await fetch(`${graph()}/${path}?access_token=${encodeURIComponent(token)}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return answer<T>(r);
}

/** Facebook no longer accepts this token (code 190): the Page must be connected again. */
const tokenDead = (e: unknown) => e instanceof FacebookError && e.code === 190;
const RECONNECT = "Facebook no longer accepts this Page's access (password changed, or the app was removed from the Page). Connect it again with “Continue with Facebook”.";

/** Records a dead token on the Page, so the card asks to connect it again. Never throws. */
async function noteSendError(e: unknown, pageId?: string) {
  if (!tokenDead(e)) return;
  // Without a Page id the send used the first Page, unless MESSENGER_PAGE_ACCESS_TOKEN was used instead.
  const id = pageId ?? (!envToken() ? (await listPages())[0]?.id : undefined);
  if (id) await updatePage(id, { tokenError: RECONNECT, checkedAt: Date.now() }).catch(() => {});
}

/* ---------- webhook subscription of a Page ---------- */

const FIELDS = ["messages", "message_echoes", "messaging_postbacks"];

/** Subscribes a Page to this app's webhook, so its messages are sent here. */
async function subscribe(pageId: string, token: string): Promise<Pick<FacebookPage, "subscribed" | "subscribeError" | "tokenError">> {
  try {
    await gpost(`${pageId}/subscribed_apps`, token, { subscribed_fields: FIELDS });
    return { subscribed: true, subscribeError: undefined, tokenError: undefined };
  } catch (e) {
    if (tokenDead(e)) return { subscribed: false, tokenError: RECONNECT };
    return { subscribed: false, subscribeError: (e as Error).message };
  }
}

/**
 * Checks a connected Page: is its token still accepted, and is it subscribed to this app's webhook
 * with the message fields? Subscribes it again when it isn't. Returns the Page as it is now.
 */
export async function checkPage(pageId: string): Promise<FacebookPageInfo | undefined> {
  const page = (await listPages()).find((p) => p.id === pageId);
  if (!page) return undefined;
  const token = unseal(page.token);
  let patch: Partial<FacebookPage>;
  if (!token) {
    patch = { subscribed: false, tokenError: "This Page's saved access can't be read (the app's AUTH_SECRET changed). Connect it again." };
  } else {
    try {
      const subs = await gget<{ data: { id: string; subscribed_fields?: string[] }[] }>(`${pageId}/subscribed_apps`, { access_token: token });
      const ours = subs.data.find((a) => a.id === appId());
      const complete = ours && FIELDS.every((f) => ours.subscribed_fields?.includes(f));
      patch = complete ? { subscribed: true, subscribeError: undefined, tokenError: undefined } : await subscribe(pageId, token);
    } catch (e) {
      patch = tokenDead(e) ? { subscribed: false, tokenError: RECONNECT } : { subscribeError: (e as Error).message };
    }
  }
  await updatePage(pageId, { ...patch, checkedAt: Date.now() });
  const now = (await listPages()).find((p) => p.id === pageId);
  return now && pageInfo(now);
}

const pageInfo = ({ token: _token, ...info }: FacebookPage): FacebookPageInfo => info;

/* ---------- Facebook Login (OAuth) ---------- */

const SCOPES = ["pages_show_list", "pages_messaging", "pages_manage_metadata", "pages_read_engagement"];

export function facebookLoginUrl(redirectUri: string, state: string) {
  const q = new URLSearchParams({ client_id: appId(), redirect_uri: redirectUri, state, scope: SCOPES.join(","), response_type: "code" });
  return `https://www.facebook.com/${GRAPH_VERSION()}/dialog/oauth?${q}`;
}

/**
 * Exchanges the OAuth code, stores every Page the person picked, and subscribes them to webhooks.
 * Their recent chats are imported after the response (after()), so call it while handling a request.
 */
/**
 * `user`: the app user connecting the Pages; they own the Pages added (see lib/ownership.ts).
 * A Page someone else already connected stays theirs: a member's login leaves it as it is (`kept`);
 * an admin's renews its access but keeps its owner.
 */
export async function completeFacebookLogin(
  code: string,
  redirectUri: string,
  user: { id: string; admin: boolean },
): Promise<{ added: FacebookPage[]; kept: FacebookPage[] }> {
  const short = await gget<{ access_token: string }>("oauth/access_token", {
    client_id: appId(),
    client_secret: appSecret(),
    redirect_uri: redirectUri,
    code,
  });
  // Long-lived user token → Page tokens that don't expire.
  const long = await gget<{ access_token: string }>("oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: appId(),
    client_secret: appSecret(),
    fb_exchange_token: short.access_token,
  });
  const accounts = await gget<{ data: { id: string; name: string; access_token: string; picture?: { data?: { url?: string } } }[] }>("me/accounts", {
    fields: "id,name,access_token,picture{url}",
    limit: "100",
    access_token: long.access_token,
  });
  if (!accounts.data.length) throw new Error("No Facebook Pages were shared. Pick at least one Page in the Facebook dialog.");

  // An owner whose user was deleted counts as none: the person connecting the Page now becomes its owner.
  const userIds = new Set((await listUsers()).map((u) => u.id));
  const ownedByOther = (p: FacebookPage | undefined): p is FacebookPage => Boolean(p?.connectedBy && p.connectedBy !== user.id && userIds.has(p.connectedBy));
  const stored = await listPages();
  const fresh: FacebookPage[] = [];
  for (const a of accounts.data) {
    const old = stored.find((p) => p.id === a.id);
    if (ownedByOther(old) && !user.admin) continue;
    const sub = await subscribe(a.id, a.access_token);
    if (!sub.subscribed) console.error(`[messenger] subscribe ${a.name} failed:`, sub.subscribeError ?? sub.tokenError);
    fresh.push({ id: a.id, name: a.name, picture: a.picture?.data?.url, token: seal(a.access_token), connectedBy: user.id, connectedAt: Date.now(), checkedAt: Date.now(), ...sub });
  }
  // Saved against the Pages as they are now (the calls above take a while), with each owner checked again.
  const { added, kept } = await editPages((now) => {
    const added: FacebookPage[] = [];
    const kept: FacebookPage[] = [];
    const pages = now.filter((p) => !accounts.data.some((a) => a.id === p.id));
    for (const a of accounts.data) {
      const old = now.find((p) => p.id === a.id);
      const page = fresh.find((p) => p.id === a.id);
      if (ownedByOther(old) && (!user.admin || !page)) {
        pages.push(old);
        kept.push(old);
        continue;
      }
      if (!page) {
        if (old) pages.push(old);
        continue;
      }
      // An admin renews someone else's Page but it stays theirs.
      const done = ownedByOther(old) ? { ...page, connectedBy: old.connectedBy, connectedAt: old.connectedAt } : page;
      pages.push(done);
      added.push(done);
    }
    return { pages, result: { added, kept } };
  });
  after(async () => {
    for (const p of added) await importConversations(p.id).catch((e) => console.error(`[messenger] import ${p.name} failed:`, (e as Error).message));
  });
  return { added, kept };
}

/** Gives Pages stored without an owner (connected before owners were recorded) to `ownerId`. Never changes an owner. */
export async function backfillPageOwners(ownerId: string): Promise<number> {
  return editPages((pages) => {
    let n = 0;
    for (const p of pages) {
      if (p.connectedBy) continue;
      p.connectedBy = ownerId;
      n++;
    }
    return { pages: n ? pages : null, result: n };
  });
}

export async function disconnectPage(pageId: string) {
  const page = (await listPages()).find((p) => p.id === pageId);
  if (!page) return;
  const token = unseal(page.token);
  if (token) await gpost(`${pageId}/subscribed_apps`, token, {}, "DELETE").catch(() => {});
  await editPages((pages) => ({ pages: pages.filter((p) => p.id !== pageId), result: undefined }));
  for (const c of await listConversations()) if (c.platform === "messenger" && c.accountId === pageId) await deleteConversation(c.id);
  g.__fbStatus = undefined;
  await publish({ type: "reset" });
}

/** Imports the Page's 25 most recent Messenger conversations (last 20 messages each). Also used after Admin → Data clears chats. */
export async function importConversations(pageId: string) {
  const token = await tokenFor(pageId);
  type Msg = { id: string; message?: string; created_time: string; from?: { id: string; name?: string }; attachments?: { data: GraphAttachment[] }; sticker?: string };
  const res = await gget<{ data: { participants?: { data: { id: string; name?: string }[] }; messages?: { data: Msg[] } }[] }>(`${pageId}/conversations`, {
    platform: "messenger",
    fields: "participants,updated_time,messages.limit(20){id,message,created_time,from,sticker,attachments{mime_type,name,size,file_url,image_data{url},video_data{url}}}",
    limit: "25",
    access_token: token,
  });
  for (const conv of res.data) {
    const person = conv.participants?.data.find((p) => p.id !== pageId);
    if (!person) continue;
    const p = await profile(person.id, pageId, person.name);
    const subtitle = await pageName(pageId);
    for (const m of [...(conv.messages?.data ?? [])].reverse()) {
      await ingest({
        platform: "messenger",
        chatId: person.id,
        accountId: pageId,
        title: p.name,
        subtitle,
        avatarUrl: p.pic,
        messageId: m.id,
        direction: m.from?.id === pageId ? "out" : "in",
        text: m.message ?? "",
        attachments: importedAttachments(m.attachments?.data, m.sticker),
        at: Date.parse(m.created_time),
        countUnread: false,
      });
    }
  }
}

/** An attachment as the Graph API lists it on a stored message. */
type GraphAttachment = { mime_type?: string; name?: string; size?: number; file_url?: string; image_data?: { url?: string }; video_data?: { url?: string } };

function importedAttachments(list?: GraphAttachment[], sticker?: string): Attachment[] | undefined {
  if (sticker) return [{ kind: "sticker", url: sticker, label: "Sticker" }];
  if (!list?.length) return undefined;
  return list.map((a): Attachment => {
    const mime = a.mime_type;
    const base = { name: a.name, mime, size: a.size };
    if (a.image_data?.url) return { ...base, kind: "image", url: a.image_data.url };
    if (a.video_data?.url) return { ...base, kind: "video", url: a.video_data.url, label: "🎬 Video" };
    if (mime?.startsWith("audio/")) return { ...base, kind: "audio", url: a.file_url, label: "🎤 Voice message" };
    return { ...base, kind: "file", url: a.file_url, label: `📎 ${a.name ?? "File"}` };
  });
}

const pageName = async (pageId?: string) => {
  const p = (await listPages()).find((x) => x.id === pageId);
  return p ? `Messenger · ${p.name}` : "Facebook Messenger";
};

/* ---------- webhook health ---------- */

const VERIFIED_KEY = "messenger.webhook.verifiedAt";
const EVENT_KEY = "messenger.webhook.lastEventAt";

/** Meta verified the webhook URL (it does so when the callback URL is saved in the Meta app). */
export async function noteWebhookVerified() {
  await setMeta(VERIFIED_KEY, Date.now()).catch(() => {});
}

/** A signed call from Meta arrived. Written at most once a minute per instance (busy Pages send many). */
export async function noteWebhookEvent() {
  if (Date.now() - (g.__fbEventNoted ?? 0) < 60_000) return;
  g.__fbEventNoted = Date.now();
  await setMeta(EVENT_KEY, Date.now()).catch(() => {});
}

/* ---------- webhook verification ---------- */

/**
 * The token Meta must send when verifying the webhook: MESSENGER_VERIFY_TOKEN if set, else one made from
 * AUTH_SECRET (shown to admins in Settings), so the webhook can be set up without inventing one.
 */
export function verifyToken(): string {
  const set = cfg("MESSENGER_VERIFY_TOKEN");
  if (set) return set;
  const auth = process.env.AUTH_SECRET;
  return auth ? crypto.createHmac("sha256", auth).update("messenger-verify-token").digest("base64url").slice(0, 32) : "";
}

export function verifySubscription(params: URLSearchParams): string | null {
  const expected = verifyToken();
  const got = params.get("hub.verify_token") ?? "";
  const ok = params.get("hub.mode") === "subscribe" && Boolean(expected) && got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  return ok ? params.get("hub.challenge") : null;
}

/** On Vercel the webhook URL is public, so unsigned calls are never accepted there. */
const signatureRequired = () => Boolean(process.env.VERCEL);

export function verifySignature(rawBody: string, header: string | null): boolean {
  const secret = appSecret();
  // Without the App secret nothing can be checked: accepted only on one machine (local testing).
  if (!secret) return !signatureRequired();
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(header.slice(7), "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- incoming ---------- */

interface FbAttachment { type: string; payload?: { url?: string; title?: string } }
interface FbMessaging {
  sender: { id: string };
  recipient: { id: string };
  timestamp: number;
  message?: { mid: string; text?: string; is_echo?: boolean; attachments?: FbAttachment[]; sticker_id?: number };
  postback?: { title: string; payload: string; mid?: string };
}
interface FbWebhook { object: string; entry?: { id: string; messaging?: FbMessaging[] }[] }

const nameCache = new Map<string, string>();

/** The current profile_pic link Facebook gives for this person (signed, expires in days: only lib/fb-avatars.ts uses it). */
export async function profilePicture(psid: string, pageId: string): Promise<string | undefined> {
  const q = new URLSearchParams({ fields: "profile_pic", access_token: await tokenFor(pageId) });
  // Capped: a stalled Graph call would otherwise hold the photo request until the function is killed.
  const j = await answer<{ profile_pic?: string }>(await fetch(`${graph()}/${psid}?${q}`, { signal: AbortSignal.timeout(10_000) }));
  return j.profile_pic;
}

/**
 * Name and photo for a chat. The photo is always our own route (when the Page is known): it serves a stored
 * copy and fetches it from Facebook when needed, so chats never point at Facebook's expiring links.
 */
async function profile(psid: string, pageId?: string, knownName?: string) {
  const pic = pageId ? fbAvatarUrl(pageId, psid) : undefined;
  const cached = nameCache.get(psid);
  if (cached) return { name: cached, pic };
  const known = await getConversation(`messenger:${psid}`);
  if (known && known.title !== "Messenger user") {
    nameCache.set(psid, known.title);
    return { name: known.title, pic: pic ?? known.avatarUrl };
  }
  try {
    const j = await gget<{ first_name?: string; last_name?: string }>(psid, {
      fields: "first_name,last_name",
      access_token: await tokenFor(pageId),
    });
    const name = [j.first_name, j.last_name].filter(Boolean).join(" ") || knownName || "Messenger user";
    if (name !== "Messenger user") nameCache.set(psid, name);
    return { name, pic };
  } catch {
    return { name: knownName || "Messenger user", pic };
  }
}

function attachmentsOf(list?: FbAttachment[], stickerId?: number): Attachment[] {
  return (list ?? []).map((a) => {
    if (stickerId) return { kind: "sticker", url: a.payload?.url, label: "Sticker" };
    switch (a.type) {
      case "image": return { kind: "image", url: a.payload?.url };
      case "video": return { kind: "video", url: a.payload?.url, label: "🎬 Video" };
      case "audio": return { kind: "audio", url: a.payload?.url, label: "🎤 Voice message" };
      case "file": return { kind: "file", url: a.payload?.url, label: "📎 File" };
      case "location": return { kind: "location", label: "📍 Location" };
      default: return { kind: "other", url: a.payload?.url, label: a.payload?.title ?? "Attachment" };
    }
  });
}

/**
 * Stores every message in a webhook call. One bad event doesn't stop the others; if any failed for a
 * temporary reason (database, network), that error is thrown after the rest are stored, so the route
 * answers 5xx and Meta sends the call again (events already stored are dropped as duplicates).
 */
export async function handleMessengerWebhook(body: FbWebhook) {
  if (body?.object !== "page") return;
  let retry: unknown;
  for (const entry of Array.isArray(body.entry) ? body.entry : []) {
    for (const ev of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      try {
        await handleEvent(entry.id, ev);
      } catch (e) {
        console.error("[messenger webhook] event failed:", e);
        if (isTransientError(e)) retry ??= e;
      }
    }
  }
  if (retry) throw retry;
}

async function handleEvent(pageId: string, ev: FbMessaging) {
  const msg = ev.message;
  if (!msg && !ev.postback) return;
  // Echo = message the Page sent (from here, or from Meta Business Suite / the Page inbox).
  const echo = Boolean(msg?.is_echo);
  const psid = echo ? ev.recipient?.id : ev.sender?.id;
  if (!psid) return;
  const p = await profile(psid, pageId);
  await ingest({
    platform: "messenger",
    chatId: psid,
    accountId: pageId,
    title: p.name,
    subtitle: await pageName(pageId),
    avatarUrl: p.pic,
    messageId: msg?.mid ?? ev.postback?.mid ?? `${psid}-${ev.timestamp}`,
    direction: echo ? "out" : "in",
    text: msg?.text ?? (ev.postback ? `▶ ${ev.postback.title}` : ""),
    attachments: attachmentsOf(msg?.attachments, msg?.sticker_id),
    at: ev.timestamp,
  });
}

/* ---------- outgoing ---------- */

export async function sendMessenger(psid: string, text: string, pageId?: string) {
  const token = await tokenFor(pageId);
  if (!token) throw new Error("Messenger is not connected. Use “Continue with Facebook” in Settings.");
  let j: { message_id?: string };
  try {
    j = await gpost<{ message_id?: string }>("me/messages", token, { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } });
  } catch (e) {
    await noteSendError(e, pageId);
    throw e;
  }
  if (!j.message_id) throw new Error("Facebook didn't accept the message.");
  return j.message_id;
}

/** Sends a photo, audio, video or file to a Messenger chat (Facebook limit: 25 MB). */
export async function sendMessengerFile(psid: string, f: OutgoingFile, pageId?: string) {
  const token = await tokenFor(pageId);
  if (!token) throw new Error("Messenger is not connected. Use “Continue with Facebook” in Settings.");
  if (f.data.length > 25 * 1024 * 1024) throw new Error("Messenger can send files up to 25 MB.");
  const kind = attachmentKind(f);
  const type = kind === "image" || kind === "audio" || kind === "video" ? kind : "file";
  const form = new FormData();
  form.set("recipient", JSON.stringify({ id: psid }));
  form.set("messaging_type", "RESPONSE");
  form.set("message", JSON.stringify({ attachment: { type, payload: { is_reusable: false } } }));
  form.set("filedata", new Blob([new Uint8Array(f.data)], { type: f.mime }), f.name);
  let j: { message_id?: string };
  try {
    j = await answer<{ message_id?: string }>(await fetch(`${graph()}/me/messages?access_token=${encodeURIComponent(token)}`, { method: "POST", body: form }));
  } catch (e) {
    await noteSendError(e, pageId);
    throw e;
  }
  if (!j.message_id) throw new Error("Facebook didn't accept the file.");
  return j.message_id;
}

export async function markSeenMessenger(psid: string, pageId?: string) {
  const token = await tokenFor(pageId);
  if (token) await gpost("me/messages", token, { recipient: { id: psid }, sender_action: "mark_seen" }).catch(() => {});
}

/* ---------- status ---------- */

const g = globalThis as unknown as { __fbStatus?: { at: number; s: PlatformStatus }; __fbEventNoted?: number };

/** Forget the cached status, e.g. after the app credentials change. */
export function resetMessengerStatus() {
  g.__fbStatus = undefined;
}

/**
 * admin: include the verify token (to paste into the Meta app).
 * include: only these Pages (a member sees just their own; a MESSENGER_PAGE_ACCESS_TOKEN Page is the app's, not theirs).
 */
export async function messengerStatus(
  admin = false,
  include?: (p: FacebookPage) => boolean,
): Promise<PlatformStatus & { oauthAvailable: boolean; pages: FacebookPageInfo[]; setup: MessengerSetup }> {
  const [stored, verifiedAt, lastEventAt] = await Promise.all([listPages(), getMeta(VERIFIED_KEY), getMeta(EVENT_KEY)]);
  const pages = (include ? stored.filter(include) : stored).map(pageInfo);
  const token = verifyToken();
  const setup: MessengerSetup = {
    app: oauthAvailable(),
    verifyTokenSet: Boolean(token),
    verifyToken: admin && token ? token : undefined,
    verifiedAt: verifiedAt as number | undefined,
    lastEventAt: lastEventAt as number | undefined,
  };
  const extra = { oauthAvailable: oauthAvailable(), pages, setup };
  if (pages.length) {
    const broken = pages.filter((p) => p.tokenError);
    return {
      configured: true,
      connected: broken.length < pages.length,
      account: pages.map((p) => p.name).join(", "),
      mode: "Facebook Login",
      error: broken.length ? `${broken.map((p) => p.name).join(", ")}: connect again with “Continue with Facebook”.` : undefined,
      ...extra,
    };
  }
  if (!envToken() || include) return { configured: false, connected: false, ...extra };
  if (signatureRequired() && !appSecret()) {
    return { configured: true, connected: false, mode: "Page token", error: "Add the App secret (Admin → API apps) to receive messages: without it the webhook can't be checked.", ...extra };
  }
  if (!g.__fbStatus || Date.now() - g.__fbStatus.at > 60_000) {
    let s: PlatformStatus;
    try {
      const j = await gget<{ name?: string }>("me", { fields: "name", access_token: envToken() });
      s = { configured: true, connected: true, account: j.name, mode: "Page token" };
    } catch (e) {
      s = { configured: true, connected: false, error: (e as Error).message };
    }
    g.__fbStatus = { at: Date.now(), s };
  }
  return { ...g.__fbStatus.s, ...extra };
}
