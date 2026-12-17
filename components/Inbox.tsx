"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import type { Access, AppStatus, BillingInfo, Conversation, InboxEvent, Message, Platform, SessionUser, TgFolder } from "@/lib/types";
import { Icon, PlatformBadge, PlatformIcon, paths, platformName, platformText } from "./icons";
import { SettingsPanel } from "./SettingsPanel";
import { UserAvatar } from "./UserAvatar";
import { AttachmentView } from "./Attachments";
import { Composer, type Outgoing } from "./Composer";
import { pickerStickerUrl, type StickerPick } from "./EmojiPicker";
import { useBlockFileDrop } from "./useBlockFileDrop";
import MessageText from "./MessageText";
import { MediaViewerProvider, useMediaItems } from "./MediaViewer";
import { SideRail } from "./SideRail";
import { ownerOf, type OwnerMaps } from "@/lib/owner-of";
import { LockedView } from "./LockedView";
import { CallMenu } from "./CallMenu";
import { LOCKED_EVENT, PlanEndingBanner, PlansPanel, fetchBilling, noteLocked } from "./Plans";
import { useLang, useT } from "./LanguageProvider";
import { formatDate, type Entry, type Lang, type Vars } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import { inbox } from "@/lib/i18n/inbox";
import { mediaLabel } from "@/lib/i18n/media";

/** The translate function from useT(), handed to the helpers below that build messages outside a component. */
type T = (entry: Entry, vars?: Vars) => string;

type Filter = "all" | Platform;

const AVATAR_COLORS = ["bg-rose-500", "bg-amber-500", "bg-emerald-500", "bg-violet-500", "bg-sky-500", "bg-fuchsia-500", "bg-teal-500"];

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

function Avatar({ c, size = "size-11" }: { c: Conversation; size?: string }) {
  const color = AVATAR_COLORS[[...c.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AVATAR_COLORS.length];
  // A photo that fails to load shows the initials, and is tried again a couple of times
  // (it may only be unavailable for a moment, e.g. right after the server restarts).
  const [fail, setFail] = useState<{ src: string; tries: number; waiting: boolean } | null>(null);
  const f = fail && fail.src === c.avatarUrl ? fail : null;
  const src = c.avatarUrl && !f?.waiting ? c.avatarUrl : undefined;
  useEffect(() => {
    if (!f?.waiting || f.tries > 2) return;
    const t = setTimeout(() => setFail({ ...f, waiting: false }), 20_000 * f.tries);
    return () => clearTimeout(t);
  }, [f]);
  const setFailed = (url: string) => setFail({ src: url, tries: (f?.tries ?? 0) + 1, waiting: true });
  return (
    <div className={`relative shrink-0 ${size}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} className={`${size} rounded-full bg-paper object-cover`} />
      ) : (
        <div className={`${size} ${color} grid place-items-center rounded-full text-sm font-semibold text-white`}>{initials(c.title)}</div>
      )}
      <PlatformBadge platform={c.platform} className="absolute -right-0.5 -bottom-0.5 size-[18px] rounded-full bg-surface ring-2 ring-surface" />
    </div>
  );
}

function shortTime(at: number, lang: Lang) {
  const d = new Date(at);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return formatDate(lang, d, { hour: "2-digit", minute: "2-digit" });
  const diffDays = (now.getTime() - at) / 86_400_000;
  if (diffDays < 6) return formatDate(lang, d, { weekday: "short" });
  return formatDate(lang, d, { day: "numeric", month: "short" });
}

function dayLabel(at: number, lang: Lang, t: T) {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return t(common.today);
  if (d.toDateString() === yesterday.toDateString()) return t(common.yesterday);
  return formatDate(lang, d, { weekday: "long", day: "numeric", month: "long" });
}

/**
 * Whether a chat of the folder's account is in a Telegram chat folder, by Telegram's own rules: pinned or
 * included chats always are, excluded ones never; any other must be of a kind the folder takes, and is
 * then left out if it is muted, read or archived when the folder says so. A chat whose kind isn't known
 * yet (not synced since folders came in) is only in folders that list it. A chat marked as unread counts
 * as unread; so does the open one (`open`): Telegram keeps it in a folder of unread chats until you leave it.
 */
function inFolder(c: Conversation, f: TgFolder, open = false): boolean {
  const peer = c.externalId;
  if (f.pinned.includes(peer) || f.include.includes(peer)) return true;
  if (f.exclude.includes(peer)) return false;
  const k = c.tgKind;
  const kindMatches =
    (k === "user" && (c.tgContact ? f.contacts : f.nonContacts)) || (k === "bot" && f.bots) || (k === "group" && f.groups) || (k === "channel" && f.broadcasts);
  if (!kindMatches) return false;
  return !((f.excludeMuted && c.tgMuted) || (f.excludeRead && c.unread === 0 && !c.tgUnreadMark && !open) || (f.excludeArchived && c.tgArchived));
}

/** How often the Telegram folders are asked for while the Telegram filter is open (the sync refreshes them every few minutes). */
const FOLDERS_POLL_MS = 60_000;

/** Internal error markers thrown by api() (never shown: postJson turns them into translated text). */
const NOT_SIGNED_IN = "Not signed in";
const PLAN_ENDED = "Your plan has ended.";

/** fetch() that sends the user back to /login when the session has expired, and to the plans when a member's plan has ended. */
async function api(input: string, init?: RequestInit) {
  const r = await fetch(input, init);
  if (r.status === 401) {
    window.location.href = "/login";
    throw new Error(NOT_SIGNED_IN);
  }
  if (r.status === 402) {
    noteLocked();
    throw new Error(PLAN_ENDED);
  }
  return r;
}

/** The stream can't report a 401 itself (nor can a Blob upload); check whether the session is still valid. */
function checkSession() {
  void fetch("/api/auth/session")
    .then((r) => r.json())
    .then((s: { user: SessionUser | null }) => {
      if (!s.user) window.location.href = "/login";
    })
    .catch(() => {});
}

/** /api/status, plus how this server takes files: straight to Blob storage, or inside the message form. */
type Status = AppStatus & { uploads?: "blob" | "form" };

/** What GET /api/updates answers. `reset`: we fell too far behind, so reload everything. */
type Updates = { cursor: number; reset?: boolean; events?: InboxEvent[] };

/** What a successful send answers. */
type Sent = { message?: Message; conversation?: Conversation };
/** uncertain: the request may have reached the server (no answer, or a 5xx), so the message may exist. */
type SendResult = Sent | { error: string; uncertain?: boolean };

/** A saved message may carry the placeholder id we sent along with it. */
type WithClientId = Message & { clientId?: string };

/**
 * How often open inboxes ask for changes: often while looked at, rarely in a background tab.
 * Every poll is a serverless call (and may trigger a Telegram sync), so not more often than needed.
 * Where the server can hold an answer until something changes (status.updates "wait", one machine),
 * a tab someone is looking at asks again right after each answer instead (WAIT_GAP_MS apart).
 */
const POLL_VISIBLE_MS = 5000;
const POLL_HIDDEN_MS = 60_000;
const POLL_MAX_MS = 60_000;
const WAIT_GAP_MS = 300;
/** A held request answered empty sooner than this wasn't really held (e.g. a proxy): wait the normal interval. */
const WAIT_MIN_MS = 1000;
/**
 * An updates request with no answer by then is given up (the server holds one for 25 s at most): a connection
 * that died quietly (network switch, sleep) would otherwise hang until the browser's own timeout.
 */
const HELD_TIMEOUT_MS = 35_000;
const PLAIN_TIMEOUT_MS = 20_000;
/** Bigger files go up to Blob storage in parts (faster, and a failed part is retried on its own). */
const MULTIPART_BYTES = 10 * 1024 * 1024;

/** Placeholder ids of text bubbles shown before the server has saved the message. */
const isLocal = (m: Message) => m.id.startsWith("local:");

/** Puts a message into a chat's list: replaces it by id, or adds it (in place of our own placeholder, if it is one). */
function mergeMessage(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    // A "sending" copy that arrives late must not undo the result we already have.
    if (m.status === "sending" && list[i].status && list[i].status !== "sending") return list;
    return list.map((x, j) => (j === i ? m : x));
  }
  if (m.direction === "out") {
    // Our own text (or sticker), saved by the server: it takes its placeholder's place (by the id we sent, else a text by its text).
    const cid = (m as WithClientId).clientId;
    let local = cid ? list.findIndex((x) => x.id === cid) : -1;
    if (local < 0 && !m.attachments?.length) local = list.findIndex((x) => isLocal(x) && !x.attachments?.length && x.text === m.text);
    if (local >= 0) return list.map((x, j) => (j === local ? m : x));
  }
  return [...list, m];
}

/** A file name that is safe in a storage path (the original name is sent along separately). */
function storageName(name: string) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).replace(/[^a-z0-9]/gi, "").slice(0, 10) : "";
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
  return ext ? `${base}.${ext}` : base;
}

/** POSTs JSON; resolves to the answer, or an error message (marked uncertain when it may have arrived). */
async function postJson(url: string, body: unknown, t: T): Promise<SendResult> {
  // Offline: nothing can have reached the server, so it's safe to give the text back.
  if (!navigator.onLine) return { error: t(inbox.youreOffline) };
  let r: Response;
  try {
    r = await api(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    if ((e as Error).message === NOT_SIGNED_IN) return { error: t(inbox.sessionEnded) };
    // 402: refused before anything was done (the plans are shown instead).
    if ((e as Error).message === PLAN_ENDED) return { error: t(inbox.planEnded) };
    // The connection dropped: the request may still have been handled.
    return { error: t(inbox.noAnswer), uncertain: true };
  }
  const data = (await r.json().catch(() => null)) as (Sent & { error?: string }) | null;
  if (r.ok) return data ?? { error: t(inbox.answerCutOff), uncertain: true };
  // 5xx (including a platform timeout): the work may have been done before it failed.
  if (r.status >= 500) return { error: data?.error ?? t(inbox.serverError, { status: r.status }), uncertain: true };
  return { error: data?.error ?? t(inbox.couldntSend, { status: r.status }) };
}

/**
 * The inbox page. A member whose trial or plan has ended gets the plans instead (LockedView), also when a
 * request answers 402 while the inbox is open; paying there opens the inbox without a reload.
 */
export default function Inbox({ user, billing }: { user: SessionUser; billing: BillingInfo }) {
  const [info, setInfo] = useState(billing);
  useEffect(() => {
    const locked = () =>
      void fetchBilling().then((b) =>
        // Couldn't ask: the 402 already said the plan has ended.
        setInfo((cur) => b ?? { ...cur, access: { ...cur.access, active: false, kind: "expired" } }),
      );
    window.addEventListener(LOCKED_EVENT, locked);
    return () => window.removeEventListener(LOCKED_EVENT, locked);
  }, []);
  const setAccess = useCallback((access: Access) => setInfo((cur) => ({ ...cur, access })), []);
  // Members: the plan again now and then (an inbox stays open for days), so the "ends soon" banner and the
  // Settings pill stay current, and the chats lock (or a payment made elsewhere shows) without a reload.
  const active = info.access.active;
  const member = user.role !== "admin";
  useEffect(() => {
    if (!active || !member) return;
    let last = Date.now();
    const refresh = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5 * 60_000) return;
      last = Date.now();
      const b = await fetchBilling();
      if (b) setInfo(b);
    };
    const t = setInterval(() => void refresh(), 15 * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, member]);
  if (!info.access.active) return <LockedView user={user} info={info} onUnlocked={setAccess} />;
  return <InboxMain user={user} billing={info} onAccess={setAccess} />;
}

function InboxMain({ user: initialUser, billing, onAccess }: { user: SessionUser; billing: BillingInfo; onAccess: (a: Access) => void }) {
  const t = useT();
  const { lang } = useLang();
  const [user, setUser] = useState(initialUser);
  const isMember = user.role !== "admin";
  /** Members: the Plan panel is open. */
  const [showPlans, setShowPlans] = useState(false);
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  /** With several Telegram accounts: show only this one's chats (null: all). */
  const [tgAccount, setTgAccount] = useState<string | null>(null);
  /** With several Facebook Pages: show only this one's Messenger chats (null: all). */
  const [fbPage, setFbPage] = useState<string | null>(null);
  /** Admins, when chats belong to more than one person: show only this person's chats (null: everyone's). */
  const [member, setMember] = useState<string | null>(null);
  /** Telegram chat folders of each connected account (last answer kept), and the folder picked (null: all chats). */
  const [tgFolders, setTgFolders] = useState<Record<string, TgFolder[]>>({});
  const [tgFolder, setTgFolder] = useState<{ acct: string; id: number } | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;
  /** A "reset" event asked for a full reload; the poll loop does it (and retries it if it fails). */
  const needsReloadRef = useRef(false);
  /** The server holds /api/updates?wait=1 until something changes (from /api/status). */
  const waitRef = useRef(false);
  useBlockFileDrop();

  const loadConversations = useCallback(async () => {
    const r = await api("/api/conversations");
    if (!r.ok) throw new Error(`Couldn't load chats (${r.status})`);
    const list = (await r.json()) as Conversation[];
    setConversations(Object.fromEntries(list.map((c) => [c.id, c])));
  }, []);

  const loadStatus = useCallback(async () => {
    const s = (await api("/api/status").then((r) => r.json())) as Status;
    waitRef.current = s.updates === "wait";
    setStatus(s);
    return s;
  }, []);

  const loadMessages = useCallback(async (id: string) => {
    const r = await api(`/api/conversations/${encodeURIComponent(id)}/messages`);
    if (!r.ok) return;
    const list = (await r.json()) as Message[];
    // Keep our placeholders (sending, or not confirmed) unless the server's list already has them.
    const savedFor = (l: Message) =>
      list.some((m) => (m as WithClientId).clientId === l.id || (m.direction === "out" && !m.attachments?.length && m.text === l.text && Math.abs(m.at - l.at) < 10 * 60_000));
    setMessages((s) => ({ ...s, [id]: [...list, ...(s[id] ?? []).filter((l) => isLocal(l) && !savedFor(l))] }));
  }, []);

  const markRead = useCallback((id: string) => {
    void api(`/api/conversations/${encodeURIComponent(id)}/read`, { method: "POST" }).catch(() => {});
    setConversations((s) => (s[id] ? { ...s, [id]: { ...s[id], unread: 0, tgUnreadMark: false } } : s));
  }, []);

  /** Adds or replaces a message in its chat, if that chat's messages are loaded (others load when opened). */
  const putMessage = useCallback((m: Message) => {
    setMessages((s) => {
      const list = s[m.conversationId];
      return list ? { ...s, [m.conversationId]: mergeMessage(list, m) } : s;
    });
  }, []);

  /** One change from the server, applied the same way the live stream's events used to be. */
  const applyEvent = useCallback(
    (ev: InboxEvent) => {
      if (ev.type === "reset") {
        setActiveId(null);
        activeRef.current = null; // the reload runs before the next render
        setMessages({});
        needsReloadRef.current = true;
        return;
      }
      const isActiveIncoming = ev.type === "message" && ev.message.direction === "in" && ev.conversation.id === activeRef.current && document.visibilityState === "visible";
      setConversations((s) => ({ ...s, [ev.conversation.id]: isActiveIncoming ? { ...ev.conversation, unread: 0 } : ev.conversation }));
      if (ev.type === "message") {
        putMessage(ev.message);
        if (isActiveIncoming) markRead(ev.conversation.id);
      }
    },
    [markRead, putMessage],
  );

  /** We missed too many changes to catch up one by one: reload the list and the open chat. */
  const reloadAfterGap = useCallback(async () => {
    const id = activeRef.current;
    setMessages((s) => (id && s[id] ? { [id]: s[id] } : {}));
    await loadConversations();
    if (id) await loadMessages(id);
  }, [loadConversations, loadMessages]);

  // Coming back from "Continue with Facebook": reopen Settings with the result.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // Opened from Messenger / Telegram in another page's side rail: show that platform's chats.
    const f = q.get("filter");
    if (f === "messenger" || f === "telegram") {
      setFilter(f);
      window.history.replaceState(null, "", "/");
    }
    // Opened from the dashboard's "Most active chats": jump straight into that chat.
    const chat = q.get("chat");
    if (chat) {
      setActiveId(chat);
      window.history.replaceState(null, "", "/");
    }
    if (q.get("settings")) {
      setShowSettings(true);
      setFlash(q.get("fb"));
      window.history.replaceState(null, "", "/");
    }
    // Opened from the Plan item of another page's menu (members).
    if (q.get("plans")) {
      if (isMember) setShowPlans(true);
      window.history.replaceState(null, "", "/");
    }
  }, []);

  // Connection status: every 30 s while the tab is looked at, and right away when it is again.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    void loadStatus().catch(() => {});
    const t = setInterval(() => {
      if (visible()) void loadStatus().catch(() => {});
    }, 30_000);
    const wake = () => {
      if (visible()) void loadStatus().catch(() => {});
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [loadStatus]);

  // Telegram chat folders: only while the Telegram filter is open, then every minute while the tab is looked at.
  const tgUserConnected = Boolean(status?.telegramUser.connected);
  useEffect(() => {
    if (filter !== "telegram" || !tgUserConnected) return;
    let stopped = false;
    const load = () =>
      void api("/api/telegram/folders")
        .then((r) => (r.ok ? (r.json() as Promise<{ accounts?: Record<string, TgFolder[]> }>) : null))
        .then((d) => {
          if (stopped || !d?.accounts) return;
          const accounts = d.accounts;
          setTgFolders(accounts);
          // The picked folder was deleted in Telegram (or its account signed out): back to all chats.
          setTgFolder((cur) => (cur && !(accounts[cur.acct] ?? []).some((f) => f.id === cur.id) ? null : cur));
        })
        .catch(() => {});
    load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, FOLDERS_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [filter, tgUserConnected]);

  // Live updates: ask the server what changed every few seconds, or right after each answer where the
  // server holds the answer until something changes (one request at a time).
  useEffect(() => {
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let cursor: number | null = null;
    let listLoaded = false;
    /**
     * The last answer was a held request that came back at once with nothing (or with "reset", e.g. two
     * server processes answering in turn): don't ask again right away.
     */
    let quickEmpty = false;
    /** The updates request in flight (so it can be ended early), and whether it is a held one. */
    let current: { abort: AbortController; wait: boolean } | undefined;
    /** We ended the request in flight ourselves: not a failure. */
    let cutShort = false;
    /** Asked to poll again as soon as the one running finishes. */
    let again = false;
    /** When the tab was looked at again (or the network came back): the first failure just after is the old connection's. */
    let wokeAt = 0;

    const fetchUpdates = async (since: number | null): Promise<Updates> => {
      const q = new URLSearchParams();
      if (since !== null) q.set("since", String(since));
      const visible = document.visibilityState === "visible";
      // Lets the server skip background work (the Telegram sync, its live connection) for tabs nobody is looking at.
      if (visible) q.set("visible", "1");
      // Background tabs keep their slow, quick-answer polls.
      const wait = visible && waitRef.current && since !== null;
      if (wait) q.set("wait", "1");
      const qs = q.toString();
      const started = Date.now();
      const c = { abort: new AbortController(), wait };
      current = c;
      const timeout = setTimeout(() => c.abort.abort(), wait ? HELD_TIMEOUT_MS : PLAIN_TIMEOUT_MS);
      try {
        const r = await api(`/api/updates${qs ? `?${qs}` : ""}`, { cache: "no-store", signal: c.abort.signal });
        if (!r.ok) throw new Error(`Updates failed (${r.status})`);
        const u = (await r.json()) as Updates;
        quickEmpty = wait && (Boolean(u.reset) || (!u.events?.length && Date.now() - started < WAIT_MIN_MS));
        return u;
      } finally {
        clearTimeout(timeout);
        if (current === c) current = undefined;
      }
    };

    /** Ends the request in flight now (it isn't counted as a failure). */
    const cut = () => {
      if (!current) return;
      cutShort = true;
      current.abort.abort();
    };

    /** A full reload asked for by a "reset" event; the flag stays set until it succeeds. */
    async function reloadIfAsked() {
      if (!needsReloadRef.current) return;
      await reloadAfterGap();
      needsReloadRef.current = false;
    }

    function schedule() {
      clearTimeout(timer);
      const visible = document.visibilityState === "visible";
      const base = visible ? POLL_VISIBLE_MS : POLL_HIDDEN_MS;
      // Held requests: the next one goes out right away (the answer already waited for a change).
      const next = visible && waitRef.current && cursor !== null && !quickEmpty ? WAIT_GAP_MS : base;
      const delay = failures ? Math.min(POLL_MAX_MS, base * 2 ** Math.min(failures, 5)) : next;
      timer = setTimeout(() => void poll(), delay);
    }

    async function poll() {
      if (running || stopped) return;
      running = true;
      clearTimeout(timer);
      try {
        if (cursor === null) {
          // The cursor comes before the list, so a change made while the list loads arrives with the next poll.
          const first = await fetchUpdates(null);
          if (stopped) return;
          await loadConversations();
          cursor = first.cursor;
          listLoaded = true;
        } else {
          await reloadIfAsked();
          const u = await fetchUpdates(cursor);
          if (stopped) return;
          // The cursor moves on only once the changes are in: if the reload fails, the next poll
          // gets the same answer and tries again.
          if (u.reset) await reloadAfterGap();
          else for (const ev of u.events ?? []) applyEvent(ev);
          cursor = u.cursor;
          await reloadIfAsked();
        }
        failures = 0;
        if (!stopped) setLive(true);
      } catch {
        quickEmpty = false;
        if (stopped) return;
        // Ended by us (tab hidden, or a fresh one asked for), or the old connection failing right after the
        // tab came back: ask again instead of showing Offline and backing off.
        if (cutShort || (!failures && Date.now() - wokeAt < 3000)) {
          wokeAt = 0;
          if (document.visibilityState === "visible") again = true;
          return;
        }
        failures++;
        setLive(false);
        checkSession();
        // Show the chats even while updates can't be fetched.
        if (!listLoaded) await loadConversations().then(() => (listLoaded = true), () => {});
      } finally {
        running = false;
        cutShort = false;
        if (!stopped) {
          if (again) {
            again = false;
            clearTimeout(timer);
            timer = setTimeout(() => void poll(), 0);
          } else schedule();
        }
      }
    }

    // Back on the tab (or the network): catch up now instead of at the next slow tick. A request still
    // in flight may be on a connection that died meanwhile, so it is replaced by a fresh one.
    const wake = () => {
      if (document.visibilityState !== "visible") {
        // A held request is no use to a hidden tab (it keeps a connection busy); its slow polls take over.
        if (current?.wait) cut();
        return;
      }
      wokeAt = Date.now();
      if (running) {
        again = true;
        cut();
      } else void poll();
    };
    void poll();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      // Ends a held request when the inbox closes, so it doesn't keep a connection busy.
      current?.abort.abort();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [applyEvent, loadConversations, reloadAfterGap]);

  // Open a chat
  useEffect(() => {
    if (!activeId) return;
    markRead(activeId);
    if (messages[activeId]) return;
    void loadMessages(activeId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  /** Shows what the server answered to a send right away, without waiting for the next poll. */
  const applySent = useCallback(
    (sent: Sent) => {
      const c = sent.conversation;
      // Never replace a newer copy that a poll already brought.
      if (c) setConversations((s) => (s[c.id] && s[c.id].lastAt > c.lastAt ? s : { ...s, [c.id]: c }));
      if (sent.message) putMessage(sent.message);
    },
    [putMessage],
  );

  /** Changes (or, with null, removes) a placeholder bubble, if it is still there. */
  const patchLocal = useCallback((convId: string, id: string, patch: Partial<Message> | null) => {
    setMessages((s) => {
      const list = s[convId];
      if (!list?.some((x) => x.id === id)) return s;
      return { ...s, [convId]: patch ? list.map((x) => (x.id === id ? { ...x, ...patch } : x)) : list.filter((x) => x.id !== id) };
    });
  }, []);

  /**
   * Sends a text behind a "sending" bubble. The placeholder's id goes along as clientId, so the
   * server can recognise a resend and the saved message can find its placeholder.
   * retryId: "Send again" on a bubble that wasn't confirmed. Returns an error for the message box, or null.
   */
  async function sendText(conv: Conversation, text: string, retryId?: string): Promise<string | null> {
    const url = `/api/conversations/${encodeURIComponent(conv.id)}/messages`;
    const id = retryId ?? `local:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    if (retryId) patchLocal(conv.id, id, { status: "sending", error: undefined });
    else putMessage({ id, conversationId: conv.id, platform: conv.platform, direction: "out", text, at: Date.now(), status: "sending" });
    const res = await postJson(url, { text, clientId: id }, t);
    if ("error" in res) {
      // It may have been saved (even delivered): keep the bubble rather than invite a duplicate.
      // A poll that brings the saved message replaces it. A retry keeps its bubble too, so the text isn't lost.
      if (res.uncertain || retryId) {
        patchLocal(conv.id, id, { status: "failed", error: res.uncertain ? t(inbox.unconfirmedText) : t(inbox.notSentReason, { error: res.error }) });
        return null;
      }
      // Turned down for sure: the text goes back in the box.
      patchLocal(conv.id, id, null);
      return res.error;
    }
    const saved = res.message;
    setMessages((s) => {
      const list = s[conv.id];
      if (!list?.some((x) => x.id === id)) return s;
      const swap = saved && !list.some((x) => x.id === saved.id);
      return { ...s, [conv.id]: swap ? list.map((x) => (x.id === id ? saved : x)) : list.filter((x) => x.id !== id) };
    });
    applySent(res);
    return null;
  }

  /**
   * Sends a sticker from the picker behind a "sending" bubble (your Telegram accounts' chats). Unlike a text, a bubble
   * that wasn't confirmed isn't kept for "Send again": it goes, and the message box says why (a poll brings the
   * message if it did go out).
   */
  async function sendSticker(conv: Conversation, s: StickerPick): Promise<string | null> {
    const url = `/api/conversations/${encodeURIComponent(conv.id)}/messages`;
    const id = `local:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    putMessage({
      id,
      conversationId: conv.id,
      platform: conv.platform,
      direction: "out",
      text: "",
      attachments: [{ kind: "sticker", url: pickerStickerUrl(conv.accountId || "main", s.id), label: `${s.emoji} Sticker`.trim(), mime: s.mime, ...(s.emoji ? { emoji: s.emoji } : {}) }],
      at: Date.now(),
      status: "sending",
    });
    const res = await postJson(url, { sticker: { id: s.id }, clientId: id }, t);
    if ("error" in res) {
      patchLocal(conv.id, id, null);
      return res.uncertain ? t(inbox.unconfirmedSticker) : res.error;
    }
    const saved = res.message;
    setMessages((st) => {
      const list = st[conv.id];
      if (!list?.some((x) => x.id === id)) return st;
      const swap = saved && !list.some((x) => x.id === saved.id);
      return { ...st, [conv.id]: swap ? list.map((x) => (x.id === id ? saved : x)) : list.filter((x) => x.id !== id) };
    });
    applySent(res);
    return null;
  }

  /** Sends a reply: text right away (with a "sending" bubble), stickers likewise, files through Blob storage or the message form. */
  async function send(conv: Conversation, m: Outgoing, onProgress: (p: number) => void): Promise<string | null> {
    if (m.sticker) return sendSticker(conv, m.sticker);
    if (!m.file) return sendText(conv, m.text);
    const url = `/api/conversations/${encodeURIComponent(conv.id)}/messages`;
    let res: SendResult;
    const f = m.file;
    const mode = (status ?? (await loadStatus().catch(() => null)))?.uploads ?? "form";
    if (mode === "blob") {
      // Straight from the browser to storage: serverless requests can't carry big files.
      let pathname: string;
      try {
        const blob = await upload(`incoming/${storageName(f.name)}`, f, {
          access: "private",
          handleUploadUrl: "/api/uploads",
          contentType: f.type || undefined,
          multipart: f.size > MULTIPART_BYTES,
          onUploadProgress: (e) => onProgress(e.percentage / 100),
        });
        pathname = blob.pathname;
      } catch {
        checkSession();
        return t(inbox.fileDidntUpload);
      }
      onProgress(1);
      res = await postJson(url, {
        text: m.text,
        upload: { pathname, name: f.name, mime: f.type || "application/octet-stream", size: f.size, voice: m.voice, duration: m.duration, width: m.width, height: m.height },
      }, t);
    } else {
      const form = new FormData();
      form.set("text", m.text);
      form.set("file", f, f.name);
      if (m.voice) form.set("voice", "1");
      if (m.duration) form.set("duration", String(m.duration));
      if (m.width && m.height) {
        form.set("width", String(m.width));
        form.set("height", String(m.height));
      }
      res = await postForm(url, form, onProgress, t);
    }
    // No answer: it may have gone through, so say so rather than invite a duplicate.
    if ("error" in res) return res.uncertain ? t(inbox.unconfirmedFile) : res.error;
    // Messenger sends a file and its caption as two messages; this is the last one, the poll brings the other.
    applySent(res);
    return null;
  }

  /*
   * Admins see everyone's chats; the member filter narrows them to one person's. Who owns what comes from
   * /api/status (the owner of each Telegram account and Page), read the same way as on the server (lib/owner-of.ts).
   * Shown only when chats belong to more than one person, so a single admin's inbox looks as it always did.
   */
  const owners = useMemo(() => {
    const maps: OwnerMaps = { tg: {}, pages: {} };
    const names = new Map<string, string>();
    for (const a of status?.telegramUser.accounts ?? []) {
      if (!a.ownerId) continue;
      maps.tg[a.id] = a.ownerId;
      if (a.ownerName) names.set(a.ownerId, a.ownerName);
    }
    for (const p of status?.messenger.pages ?? []) {
      if (!p.connectedBy) continue;
      maps.pages[p.id] = p.connectedBy;
      if (p.connectedByName) names.set(p.connectedBy, p.connectedByName);
    }
    const people = user.role === "admin" && names.size > 1 ? [...names].map(([id, name]) => ({ id, name })) : [];
    return { maps, people };
  }, [status, user.role]);
  const memberOn = member && owners.people.some((p) => p.id === member) ? member : null;
  const all = useMemo(() => {
    const sorted = Object.values(conversations).sort((a, b) => b.lastAt - a.lastAt);
    return memberOn ? sorted.filter((c) => ownerOf(c, owners.maps) === memberOn) : sorted;
  }, [conversations, memberOn, owners]);
  /** For the chips inside the list: follows the admin's member filter. */
  const unreadBy = useMemo(() => countUnread(all), [all]);
  /** For the side rail, the tab bar and the tab title: every chat this user sees, so a member filter doesn't hide new messages elsewhere. */
  const unreadTotal = useMemo(() => countUnread(Object.values(conversations)), [conversations]);
  /** Short names of the Telegram accounts, when there is more than one (else empty: nothing to tell apart). */
  const tgNames = useMemo(() => {
    const list = status?.telegramUser.accounts ?? [];
    return list.length > 1 ? list.map((a) => ({ id: a.id, owner: a.ownerId, name: (a.name ?? t(inbox.account)).replace(/\s*\(.*\)$/, "") || t(inbox.account) })) : [];
  }, [status, t]);
  /** The account chips: those of the person picked in the member filter, when they have more than one. */
  const tgAccounts = useMemo(() => {
    const list = memberOn ? tgNames.filter((a) => a.owner === memberOn) : tgNames;
    return list.length > 1 ? list : [];
  }, [tgNames, memberOn]);
  /** The Page chips under Messenger: the connected Pages (of the person picked in the member filter), when there are several. */
  const fbPages = useMemo(() => {
    const list = (status?.messenger.pages ?? []).filter((p) => !memberOn || p.connectedBy === memberOn).map((p) => ({ id: p.id, name: p.name }));
    return list.length > 1 ? list : [];
  }, [status, memberOn]);
  const accountName = (c: Conversation) => (c.platform === "telegram" && c.source === "user" ? tgNames.find((a) => a.id === (c.accountId || "main"))?.name : undefined);
  /**
   * The account whose chat folders are shown: the picked account, or the only connected one. None with
   * several accounts and "All accounts" picked: their folders differ, so there is no one set to show.
   */
  const folderAcct = useMemo(() => {
    if (filter !== "telegram") return null;
    if (tgAccount && tgAccounts.some((a) => a.id === tgAccount)) return tgAccount;
    if (tgAccounts.length > 0) return null;
    const live = (status?.telegramUser.accounts ?? []).filter((a) => a.connected && (!memberOn || a.ownerId === memberOn));
    return live.length === 1 ? live[0].id : null;
  }, [filter, tgAccount, tgAccounts, status, memberOn]);
  const folders = useMemo(() => (folderAcct ? (tgFolders[folderAcct] ?? []) : []), [folderAcct, tgFolders]);
  const folder = tgFolder && tgFolder.acct === folderAcct ? (folders.find((f) => f.id === tgFolder.id) ?? null) : null;
  /** Chats of the folder account (only those can be in its folders). */
  const ofFolderAcct = useCallback((c: Conversation) => c.platform === "telegram" && c.source === "user" && (c.accountId || "main") === folderAcct, [folderAcct]);
  const folderUnread = useMemo(() => {
    const u: Record<number, number> = {};
    for (const f of folders) u[f.id] = all.reduce((n, c) => (ofFolderAcct(c) && inFolder(c, f) ? n + c.unread : n), 0);
    return u;
  }, [all, folders, ofFolderAcct]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const acct = filter === "telegram" && tgAccounts.some((a) => a.id === tgAccount) ? tgAccount : null;
    const page = filter === "messenger" && fbPages.some((p) => p.id === fbPage) ? fbPage : null;
    const list = all.filter(
      (c) =>
        (filter === "all" || c.platform === filter) &&
        (!acct || (c.source === "user" && (c.accountId || "main") === acct)) &&
        (!page || c.accountId === page) &&
        (!folder || (ofFolderAcct(c) && inFolder(c, folder, c.id === activeId))) &&
        (!q || c.title.toLowerCase().includes(q) || c.lastText.toLowerCase().includes(q)),
    );
    if (!folder?.pinned.length) return list;
    // Pinned chats first, in the folder's order, as in Telegram (sort is stable: the rest stay newest first).
    const rank = (c: Conversation) => {
      const i = folder.pinned.indexOf(c.externalId);
      return i < 0 ? folder.pinned.length : i;
    };
    return list.sort((a, b) => rank(a) - rank(b));
  }, [all, filter, query, tgAccount, tgAccounts, fbPage, fbPages, folder, ofFolderAcct, activeId]);

  useEffect(() => {
    document.title = unreadTotal.all ? `(${unreadTotal.all}) Chating` : "Chating";
  }, [unreadTotal.all]);

  const active = activeId ? conversations[activeId] : undefined;
  // The bot is the app's: members don't see its chats, so for them it doesn't count as connected.
  const noneConnected = status && (user.role !== "admin" || !status.telegram.configured) && !status.telegramUser.connected && !status.messenger.configured;

  return (
    <div className="flex h-dvh overflow-hidden">
      {/* Rail (shared with Dashboard and Admin) */}
      <SideRail
        active={showSettings ? "settings" : showPlans ? "plan" : filter}
        isAdmin={user.role === "admin"}
        user={user}
        unread={unreadTotal}
        onFilter={(f) => {
          setShowPlans(false);
          setFilter(f);
        }}
        onSettings={() => {
          setShowPlans(false);
          setShowSettings(true);
        }}
        onPlan={() => {
          setShowSettings(false);
          setShowPlans(true);
        }}
        settingsDot={Boolean(noneConnected)}
      />

      {/* Conversation list */}
      <aside className={`${active ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col border-r border-line bg-surface md:w-[340px]`}>
        <div className="px-4 pt-4 pb-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold tracking-tight">{t(inbox.chats)}</h1>
            <div className="flex items-center gap-2">
              <span className={`flex items-center gap-1.5 text-xs ${live ? "text-emerald-600 dark:text-emerald-400" : "text-muted"}`}>
                <span className={`size-1.5 rounded-full ${live ? "bg-emerald-500" : "bg-gray-300 dark:bg-white/25"}`} />
                {live ? t(inbox.live) : t(inbox.offline)}
              </span>
            </div>
          </div>
          <label className="mt-3 flex items-center gap-2 rounded-xl bg-paper px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-messenger/30">
            <Icon d={paths.search} className="size-4 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(inbox.searchChats)} className="w-full bg-transparent outline-none placeholder:text-muted" />
          </label>
          <div className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
            {(["all", "messenger", "telegram"] as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${filter === f ? "bg-ink text-on-ink" : "bg-paper text-ink/70 hover:bg-line"}`}
              >
                {f !== "all" && <PlatformIcon platform={f} className={`size-3.5 ${filter === f ? "text-on-ink" : platformText(f)}`} />}
                {f === "all" ? t(inbox.filterAll) : platformName(f)}
                {unreadBy[f] > 0 && <span className={`rounded-full px-1.5 text-[10px] ${filter === f ? "bg-on-ink/20" : "bg-surface"}`}>{unreadBy[f]}</span>}
              </button>
            ))}
          </div>
          {owners.people.length > 0 && (
            <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]" role="group" aria-label={t(inbox.showChatsOf)}>
              {[{ id: null as string | null, name: t(inbox.everyone) }, ...owners.people].map((p) => (
                <button
                  key={p.id ?? "everyone"}
                  onClick={() => {
                    // Accounts and folders differ per person: start on all of this person's chats.
                    if (p.id !== memberOn) {
                      setTgAccount(null);
                      setTgFolder(null);
                    }
                    setMember(p.id);
                  }}
                  className={`shrink-0 rounded-full border px-3 py-0.5 text-xs font-medium transition ${memberOn === p.id ? "border-ink bg-ink/5 text-ink" : "border-line text-ink/70 hover:bg-paper"}`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
          {filter === "telegram" && tgAccounts.length > 0 && (
            <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
              {[{ id: null as string | null, name: t(inbox.allAccounts) }, ...tgAccounts].map((a) => (
                <button
                  key={a.id ?? "all"}
                  onClick={() => {
                    // Folders belong to one account: another account starts on all its chats.
                    if (a.id !== tgAccount) setTgFolder(null);
                    setTgAccount(a.id);
                  }}
                  className={`shrink-0 rounded-full border px-3 py-0.5 text-xs font-medium transition ${tgAccount === a.id ? "border-telegram bg-telegram/10 text-telegram" : "border-line text-ink/70 hover:bg-paper"}`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
          {filter === "messenger" && fbPages.length > 0 && (
            <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
              {[{ id: null as string | null, name: t(inbox.allPages) }, ...fbPages].map((p) => (
                <button
                  key={p.id ?? "all"}
                  onClick={() => setFbPage(p.id)}
                  title={p.name}
                  className={`max-w-56 shrink-0 truncate rounded-full border px-3 py-0.5 text-xs font-medium transition ${fbPage === p.id ? "border-messenger bg-messenger/10 text-messenger" : "border-line text-ink/70 hover:bg-paper"}`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
          {folderAcct && folders.length > 0 && (
            <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
              {[null, ...folders].map((f) => {
                const on = (folder?.id ?? null) === (f?.id ?? null);
                const unread = f ? folderUnread[f.id] : 0;
                return (
                  <button
                    key={f?.id ?? "all"}
                    onClick={() => setTgFolder(f ? { acct: folderAcct, id: f.id } : null)}
                    className={`flex shrink-0 items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-medium transition ${on ? "border-telegram bg-telegram/10 text-telegram" : "border-line text-ink/70 hover:bg-paper"}`}
                  >
                    {f ? `${f.emoticon ? `${f.emoticon} ` : ""}${f.title}` : t(inbox.allChats)}
                    {unread > 0 && <span className={`rounded-full px-1.5 text-[10px] ${on ? "bg-telegram/15" : "bg-paper"}`}>{unread}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {isMember && <PlanEndingBanner access={billing.access} onPlans={() => setShowPlans(true)} />}

        {noneConnected && (
          <button onClick={() => setShowSettings(true)} className="mx-3 mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-xs text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/15">
            <b>{t(inbox.noAccountsTitle)}</b> {Object.values(conversations).some((c) => c.demo) ? `${t(inbox.sampleChatsNote)} ` : ""}
            {t(inbox.openSettingsBefore)} <u>{t(common.settings)}</u> {t(inbox.openSettingsAfter)}
          </button>
        )}

        <ul className="scroll-thin flex-1 overflow-y-auto px-2 pb-2">
          {visible.map((c) => (
            <li key={c.id}>
              <button
                onClick={() => setActiveId(c.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition ${c.id === activeId ? "bg-messenger/8" : "hover:bg-paper"}`}
              >
                <Avatar c={c} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-[15px] ${c.unread ? "font-semibold" : "font-medium"}`}>{c.title}</span>
                    <span className={`shrink-0 text-[11px] ${c.unread ? "font-semibold text-messenger" : "text-muted"}`}>{shortTime(c.lastAt, lang)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-chat truncate text-[13px] ${c.unread ? "text-ink" : "text-muted"}`}>{mediaLabel(lang, c.lastText) || " "}</span>
                    {c.unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-messenger px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
                  </div>
                </div>
              </button>
            </li>
          ))}
          {visible.length === 0 && (
            <li className="px-4 py-16 text-center text-sm text-muted">{query
                ? t(inbox.emptySearch)
                : folder
                  ? t(inbox.emptyFolder)
                  : noneConnected
                    ? t(inbox.emptyNotConnected)
                    : t(inbox.emptyConnected)}</li>
          )}
        </ul>

        {/* Phones: the side rail is hidden, so its links live in a bottom bar. */}
        <nav className="pb-bar flex shrink-0 gap-1 border-t border-line/70 bg-surface/85 px-3 pt-2 backdrop-blur-xl backdrop-saturate-150 sm:hidden">
          <TabLink label={t(inbox.navChats)} active onClick={() => setFilter("all")} badge={unreadTotal.all}>
            <Icon d={paths.inbox} className="size-6" />
          </TabLink>
          <TabLink label={t(inbox.navDashboard)} href="/dashboard">
            <Icon d={paths.chart} className="size-6" />
          </TabLink>
          {user.role === "admin" ? (
            <TabLink label={t(inbox.navAdmin)} href="/admin">
              <Icon d={paths.shield} className="size-6" />
            </TabLink>
          ) : (
            <TabLink label={t(inbox.navPlan)} onClick={() => setShowPlans(true)}>
              <Icon d={paths.card} className="size-6" />
            </TabLink>
          )}
          <TabLink label={t(common.settings)} onClick={() => setShowSettings(true)} dot={noneConnected ? "amber" : undefined}>
            <UserAvatar name={user.name} src={user.avatarUrl} className="size-6 text-[10px]" />
          </TabLink>
        </nav>
      </aside>

      {/* Chat */}
      <main className={`${active ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
        {active ? (
          <ChatView
            key={active.id}
            conversation={active}
            accountName={accountName(active)}
            messages={messages[active.id]}
            onBack={() => setActiveId(null)}
            onSend={(m, p) => send(active, m, p)}
            onRetry={(m) => void sendText(active, m.text, m.id)}
            onDiscard={(m) => patchLocal(active.id, m.id, null)}
          />
        ) : (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div>
              <div className="mx-auto flex w-fit -space-x-2">
                <span className="grid size-14 place-items-center rounded-2xl bg-messenger text-white shadow-lg ring-4 ring-paper"><PlatformIcon platform="messenger" className="size-7" /></span>
                <span className="grid size-14 place-items-center rounded-2xl bg-telegram text-white shadow-lg ring-4 ring-paper"><PlatformIcon platform="telegram" className="size-7" /></span>
              </div>
              <h2 className="mt-5 text-lg font-semibold">{t(inbox.welcomeTitle)}</h2>
              <p className="mt-1 max-w-sm text-sm text-muted">{t(inbox.welcomeText)}</p>
            </div>
          </div>
        )}
      </main>

      {showSettings && (
        <SettingsPanel
          user={user}
          status={status}
          flash={flash}
          access={isMember ? billing.access : null}
          onPlans={
            isMember
              ? () => {
                  setShowSettings(false);
                  setShowPlans(true);
                }
              : undefined
          }
          onClose={() => {
            setShowSettings(false);
            setFlash(null);
          }}
          onRefresh={loadStatus}
          onUserChange={setUser}
        />
      )}
      {showPlans && isMember && <PlansPanel info={billing} onClose={() => setShowPlans(false)} onAccess={onAccess} />}
    </div>
  );
}

/** One item of the phone bottom bar: a link to another page, or a button. */
function TabLink({ label, href, onClick, active, badge, dot, children }: { label: string; href?: string; onClick?: () => void; active?: boolean; badge?: number; dot?: "amber"; children: React.ReactNode }) {
  const body = (
    <>
      {/* The current tab sits on a soft pill. */}
      <span className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors duration-200 ${active ? "bg-messenger/12 text-messenger" : "group-active:bg-paper"}`}>
        {children}
        {!!badge && <span className="absolute -top-1 right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white ring-2 ring-surface">{badge > 99 ? "99+" : badge}</span>}
        {dot && <span className="absolute top-0 right-3 size-2.5 rounded-full bg-amber-500 ring-2 ring-surface" />}
      </span>
      <span className={`text-[11px] tracking-tight ${active ? "font-semibold text-ink" : "font-medium"}`}>{label}</span>
    </>
  );
  const cls = `group flex min-h-[58px] flex-1 flex-col items-center justify-center gap-1 rounded-2xl ${active ? "text-ink" : "text-muted"}`;
  return href ? (
    <a href={href} className={cls}>{body}</a>
  ) : (
    <button onClick={onClick} className={cls}>{body}</button>
  );
}

/** Uploads form data with progress (fetch can't report upload progress). Resolves to the answer or an error message. */
function postForm(url: string, form: FormData, onProgress: (p: number) => void, t: T): Promise<SendResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    /** The whole file reached the server: from then on a dropped connection may still have sent it. */
    let uploaded = false;
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.upload.onload = () => (uploaded = true);
    xhr.onload = () => {
      if (xhr.status === 401) {
        window.location.href = "/login";
        return resolve({ error: t(common.notSignedIn) });
      }
      if (xhr.status === 402) {
        noteLocked();
        return resolve({ error: t(inbox.planEnded) });
      }
      let body: (Sent & { error?: string }) | null = null;
      try {
        body = JSON.parse(xhr.responseText) as Sent & { error?: string };
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body ?? {});
      // 413 without our JSON: the hosting platform refused the request before it reached the app.
      const fallback = xhr.status === 413 ? t(inbox.fileTooBigForServer) : t(inbox.uploadFailedStatus, { status: xhr.status });
      // 5xx (including a platform timeout): the file may have been sent before it failed.
      resolve({ error: body?.error ?? fallback, uncertain: xhr.status >= 500 });
    };
    xhr.onerror = () => resolve({ error: t(inbox.uploadFailedConnection), uncertain: uploaded });
    xhr.send(form);
  });
}

function ChatView({
  conversation: c,
  accountName,
  messages,
  onBack,
  onSend,
  onRetry,
  onDiscard,
}: {
  conversation: Conversation;
  /** Which of your Telegram accounts this chat is on (only when there are several). */
  accountName?: string;
  messages?: Message[];
  onBack: () => void;
  onSend: (m: Outgoing, onProgress: (p: number) => void) => Promise<string | null>;
  /** A text bubble the server didn't confirm: send it again, or drop it from the view. */
  onRetry: (m: Message) => void;
  onDiscard: (m: Message) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const scroller = useRef<HTMLDivElement>(null);
  const addFile = useRef<((f: File) => void) | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages?.length]);

  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      // Always handled here, so a dropped file never opens in the tab instead (which would leave the inbox).
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(false);
      const f = e.dataTransfer.files?.[0];
      if (f) addFile.current?.(f);
    },
  };

  const outBubble = c.platform === "telegram" ? "bg-telegram text-white" : "bg-messenger text-white";
  // Your own Telegram accounts: custom emoji in messages are fetched with the chat's account.
  const emojiAcct = c.platform === "telegram" && c.source === "user" ? c.accountId || "main" : undefined;
  // The chat's photos and videos, for the full-screen viewer (opened from a photo or a video's expand button).
  const senderOf = useCallback((m: Message) => (m.direction === "out" ? t(inbox.you) : m.senderName || c.title), [c.title, t]);
  const media = useMediaItems(messages, senderOf);

  return (
    <MediaViewerProvider items={media}>
    {/* The whole chat (messages, header and message box) accepts a dropped file. */}
    <div {...dropProps} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2.5 border-b border-line bg-surface px-2 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
        <button onClick={onBack} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-paper md:hidden" aria-label={t(common.back)}>
          <Icon d={paths.back} />
        </button>
        <Avatar c={c} size="size-10" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{c.title}</div>
          <div className="truncate text-xs text-muted">
            {c.subtitle}
            {accountName && <span className="sm:hidden"> · {t(inbox.viaAccount, { name: accountName })}</span>}
          </div>
        </div>
        {/* Calls happen in Telegram, the phone or Meta Business Suite: a menu of those (none for bots, groups, channels). */}
        <CallMenu key={c.id} c={c} />
        {/* Phones show only the icon, so the chat name gets the room. */}
        <span title={platformName(c.platform)} className={`flex shrink-0 items-center gap-1.5 rounded-full p-1.5 text-xs font-medium sm:px-2.5 sm:py-1 ${c.platform === "telegram" ? "bg-telegram/10 text-telegram" : "bg-messenger/10 text-messenger"}`}>
          <PlatformIcon platform={c.platform} className="size-3.5" />
          <span className="hidden sm:inline">{platformName(c.platform)}</span>
          {c.demo && <span className="hidden text-muted sm:inline">· {t(inbox.sample)}</span>}
          {c.platform === "telegram" && !c.demo && <span className="hidden opacity-70 sm:inline">· {c.source === "user" ? accountName ?? t(inbox.sourceAccount) : t(inbox.sourceBot)}</span>}
        </span>
      </header>

      <div ref={scroller} data-chat-scroller className={`scroll-thin relative flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-8 ${dragging ? "bg-messenger/5 ring-2 ring-messenger/40 ring-inset" : ""}`}>
        {dragging && <div className="pointer-events-none sticky top-2 z-10 mx-auto w-fit rounded-full bg-surface px-4 py-1.5 text-sm font-medium text-ink shadow">{t(inbox.dropToAttach)}</div>}
        {!messages && <div className="py-10 text-center text-sm text-muted">{t(common.loading)}</div>}
        {messages?.map((m, i) => {
          const prev = messages[i - 1];
          const next = messages[i + 1];
          const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
          const groupedWithNext = next && next.direction === m.direction && next.at - m.at < 5 * 60_000 && new Date(next.at).toDateString() === new Date(m.at).toDateString();
          const out = m.direction === "out";
          return (
            <div key={m.id}>
              {newDay && (
                <div className="my-4 text-center">
                  <span className="rounded-full bg-surface px-3 py-1 text-[11px] font-medium text-muted shadow-sm">{dayLabel(m.at, lang, t)}</span>
                </div>
              )}
              <div className={`animate-pop flex ${out ? "justify-end" : "justify-start"} ${groupedWithNext ? "mb-0.5" : "mb-3"}`}>
                <div className="max-w-[85%] min-w-0 sm:max-w-[65%]">
                  {m.senderName && !out && (!prev || prev.senderName !== m.senderName || newDay) && <div className="mb-0.5 ml-3 text-[11px] font-medium text-muted">{m.senderName}</div>}
                  <div className={`rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm ${out ? `${outBubble} rounded-br-md` : "rounded-bl-md bg-surface"} ${m.status === "failed" ? "opacity-60" : ""}`}>
                    {m.attachments?.map((a, k) => <AttachmentView key={k} a={a} out={out} />)}
                    {m.text && <MessageText text={m.text} emoji={m.emoji} acct={emojiAcct} className="font-chat break-words whitespace-pre-wrap" />}
                    <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] ${out ? "text-white/70" : "text-muted"}`}>
                      {formatDate(lang, m.at, { hour: "2-digit", minute: "2-digit" })}
                      {out && m.status === "sending" && <Icon d={paths.clock} className="size-3" />}
                      {out && m.status === "sent" && <Icon d={paths.check} className="size-3" />}
                    </div>
                  </div>
                  {m.status === "failed" && !isLocal(m) && (
                    <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-rose-600 dark:text-rose-400">
                      <Icon d={paths.alert} className="size-3.5" /> {m.error ? t(inbox.notSentReason, { error: m.error }) : t(inbox.notSent)}
                    </div>
                  )}
                  {m.status === "failed" && isLocal(m) && (
                    <div className="mt-1 text-right text-[11px] text-rose-600 dark:text-rose-400">
                      <span className="inline-flex items-start gap-1">
                        <Icon d={paths.alert} className="mt-px size-3.5 shrink-0" />
                        <span>{m.error}</span>
                      </span>
                      <span className="mt-0.5 flex justify-end gap-3">
                        <button onClick={() => onRetry(m)} className="font-medium underline-offset-2 hover:underline">{t(inbox.sendAgain)}</button>
                        <button onClick={() => onDiscard(m)} className="text-muted underline-offset-2 hover:underline">{t(common.remove)}</button>
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Composer key={c.id} platform={c.platform} demo={c.demo} stickerAcct={c.demo ? undefined : emojiAcct} onSend={onSend} fileRef={addFile} />
    </div>
    </MediaViewerProvider>
  );
}

/** Unread messages in these chats, in all and per platform. */
function countUnread(list: Conversation[]) {
  const u = { all: 0, telegram: 0, messenger: 0 };
  for (const c of list) {
    u.all += c.unread;
    u[c.platform] += c.unread;
  }
  return u;
}
