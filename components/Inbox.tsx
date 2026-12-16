"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppStatus, Conversation, InboxEvent, Message, Platform, SessionUser } from "@/lib/types";
import { Icon, PlatformIcon, paths, platformBg, platformName, platformText } from "./icons";
import { SettingsPanel } from "./SettingsPanel";
import { UserAvatar } from "./UserAvatar";
import { AttachmentView } from "./Attachments";
import { Composer, type Outgoing } from "./Composer";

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
      <span className={`absolute -right-0.5 -bottom-0.5 grid size-[18px] place-items-center rounded-full ring-2 ring-white ${platformBg(c.platform)} text-white`}>
        <PlatformIcon platform={c.platform} className="size-[11px]" />
      </span>
    </div>
  );
}

function shortTime(at: number) {
  const d = new Date(at);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const diffDays = (now.getTime() - at) / 86_400_000;
  if (diffDays < 6) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

function dayLabel(at: number) {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

/** fetch() that sends the user back to /login when the session has expired. */
async function api(input: string, init?: RequestInit) {
  const r = await fetch(input, init);
  if (r.status === 401) {
    window.location.href = "/login";
    throw new Error("Not signed in");
  }
  return r;
}

export default function Inbox({ user: initialUser }: { user: SessionUser }) {
  const [user, setUser] = useState(initialUser);
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;

  const loadConversations = useCallback(async () => {
    const list = (await api("/api/conversations").then((r) => r.json())) as Conversation[];
    setConversations(Object.fromEntries(list.map((c) => [c.id, c])));
  }, []);

  const loadStatus = useCallback(async () => {
    setStatus(await api("/api/status").then((r) => r.json()));
  }, []);

  const markRead = useCallback((id: string) => {
    void api(`/api/conversations/${encodeURIComponent(id)}/read`, { method: "POST" }).catch(() => {});
    setConversations((s) => (s[id] ? { ...s, [id]: { ...s[id], unread: 0 } } : s));
  }, []);

  // Coming back from "Continue with Facebook": reopen Settings with the result.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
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
  }, []);

  useEffect(() => {
    void loadConversations();
    void loadStatus();
    const t = setInterval(loadStatus, 30_000);
    return () => clearInterval(t);
  }, [loadConversations, loadStatus]);

  // Live updates
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onopen = () => setLive(true);
    es.onerror = () => {
      setLive(false);
      // The stream can't report 401 itself; check whether the session is still valid.
      void fetch("/api/auth/session").then((r) => r.json()).then((s: { user: SessionUser | null }) => {
        if (!s.user) window.location.href = "/login";
      });
    };
    es.onmessage = (e) => {
      const ev = JSON.parse(e.data) as InboxEvent;
      if (ev.type === "reset") {
        setActiveId(null);
        setMessages({});
        void loadConversations();
        return;
      }
      const isActiveIncoming = ev.type === "message" && ev.message.direction === "in" && ev.conversation.id === activeRef.current && document.visibilityState === "visible";
      setConversations((s) => ({ ...s, [ev.conversation.id]: isActiveIncoming ? { ...ev.conversation, unread: 0 } : ev.conversation }));
      if (ev.type === "message") {
        setMessages((s) => {
          const list = s[ev.message.conversationId];
          if (!list) return s;
          const i = list.findIndex((m) => m.id === ev.message.id);
          const next = i >= 0 ? list.map((m, j) => (j === i ? ev.message : m)) : [...list, ev.message];
          return { ...s, [ev.message.conversationId]: next };
        });
        if (isActiveIncoming) markRead(ev.conversation.id);
      }
    };
    return () => es.close();
  }, [loadConversations, markRead]);

  // Open a chat
  useEffect(() => {
    if (!activeId) return;
    markRead(activeId);
    if (messages[activeId]) return;
    void api(`/api/conversations/${encodeURIComponent(activeId)}/messages`)
      .then((r) => r.json())
      .then((list: Message[]) => setMessages((s) => ({ ...s, [activeId]: list })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const all = useMemo(() => Object.values(conversations).sort((a, b) => b.lastAt - a.lastAt), [conversations]);
  const unreadBy = useMemo(() => {
    const u = { all: 0, telegram: 0, messenger: 0 };
    for (const c of all) {
      u.all += c.unread;
      u[c.platform] += c.unread;
    }
    return u;
  }, [all]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((c) => (filter === "all" || c.platform === filter) && (!q || c.title.toLowerCase().includes(q) || c.lastText.toLowerCase().includes(q)));
  }, [all, filter, query]);

  useEffect(() => {
    document.title = unreadBy.all ? `(${unreadBy.all}) Chating` : "Chating";
  }, [unreadBy.all]);

  const active = activeId ? conversations[activeId] : undefined;
  const noneConnected = status && !status.telegram.configured && !status.telegramUser.connected && !status.messenger.configured;

  return (
    <div className="flex h-dvh overflow-hidden">
      {/* Rail */}
      <nav className="hidden w-[72px] shrink-0 flex-col items-center gap-2 border-r border-line bg-white py-4 sm:flex">
        <div className="mb-3 grid size-10 place-items-center rounded-xl bg-ink text-white">
          <Icon d={paths.inbox} className="size-5" />
        </div>
        <RailButton active={filter === "all"} onClick={() => setFilter("all")} label="All chats" badge={unreadBy.all}>
          <Icon d={paths.inbox} />
        </RailButton>
        <RailButton active={filter === "messenger"} onClick={() => setFilter("messenger")} label="Messenger" badge={unreadBy.messenger}>
          <PlatformIcon platform="messenger" className="size-5 text-messenger" />
        </RailButton>
        <RailButton active={filter === "telegram"} onClick={() => setFilter("telegram")} label="Telegram" badge={unreadBy.telegram}>
          <PlatformIcon platform="telegram" className="size-5 text-telegram" />
        </RailButton>
        <a href="/dashboard" title="Dashboard: message stats" aria-label="Dashboard" className="grid size-11 place-items-center rounded-xl text-muted transition hover:bg-paper">
          <Icon d={paths.chart} />
        </a>
        <div className="flex-1" />
        {user.role === "admin" && (
          <a href="/admin" title="Admin: API apps & users" aria-label="Admin" className="grid size-11 place-items-center rounded-xl text-muted transition hover:bg-paper">
            <Icon d={paths.shield} />
          </a>
        )}
        <RailButton active={showSettings} onClick={() => setShowSettings(true)} label="Settings" dot={noneConnected ? "amber" : undefined}>
          <Icon d={paths.settings} />
        </RailButton>
        <button onClick={() => setShowSettings(true)} title={`${user.name} (${user.email})`} aria-label="Account" className="mt-1 rounded-full">
          <UserAvatar name={user.name} src={user.avatarUrl} className="size-9 text-xs" />
        </button>
      </nav>

      {/* Conversation list */}
      <aside className={`${active ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col border-r border-line bg-white md:w-[340px]`}>
        <div className="px-4 pt-4 pb-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold tracking-tight">Chats</h1>
            <div className="flex items-center gap-2">
              <span className={`flex items-center gap-1.5 text-xs ${live ? "text-emerald-600" : "text-muted"}`}>
                <span className={`size-1.5 rounded-full ${live ? "bg-emerald-500" : "bg-gray-300"}`} />
                {live ? "Live" : "Offline"}
              </span>
              <button onClick={() => setShowSettings(true)} className="rounded-lg p-1.5 text-muted hover:bg-paper sm:hidden" aria-label="Connections">
                <Icon d={paths.settings} className="size-5" />
              </button>
            </div>
          </div>
          <label className="mt-3 flex items-center gap-2 rounded-xl bg-paper px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-messenger/30">
            <Icon d={paths.search} className="size-4 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats" className="w-full bg-transparent outline-none placeholder:text-muted" />
          </label>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(["all", "messenger", "telegram"] as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${filter === f ? "bg-ink text-white" : "bg-paper text-ink/70 hover:bg-line"}`}
              >
                {f !== "all" && <PlatformIcon platform={f} className={`size-3.5 ${filter === f ? "text-white" : platformText(f)}`} />}
                {f === "all" ? "All" : platformName(f)}
                {unreadBy[f] > 0 && <span className={`rounded-full px-1.5 text-[10px] ${filter === f ? "bg-white/20" : "bg-white"}`}>{unreadBy[f]}</span>}
              </button>
            ))}
          </div>
        </div>

        {noneConnected && (
          <button onClick={() => setShowSettings(true)} className="mx-3 mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-xs text-amber-900 hover:bg-amber-100">
            <b>No accounts connected yet.</b> You're seeing sample chats. Open <u>Connections</u> to link Telegram and Messenger.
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
                    <span className={`shrink-0 text-[11px] ${c.unread ? "font-semibold text-messenger" : "text-muted"}`}>{shortTime(c.lastAt)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`truncate text-[13px] ${c.unread ? "text-ink" : "text-muted"}`}>{c.lastText || " "}</span>
                    {c.unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-messenger px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
                  </div>
                </div>
              </button>
            </li>
          ))}
          {visible.length === 0 && (
            <li className="px-4 py-16 text-center text-sm text-muted">{query ? "No chats match your search." : "No chats yet. Messages will appear here as soon as someone writes to you."}</li>
          )}
        </ul>
      </aside>

      {/* Chat */}
      <main className={`${active ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
        {active ? (
          <ChatView key={active.id} conversation={active} messages={messages[active.id]} onBack={() => setActiveId(null)} />
        ) : (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div>
              <div className="mx-auto flex w-fit -space-x-2">
                <span className="grid size-14 place-items-center rounded-2xl bg-messenger text-white shadow-lg ring-4 ring-paper"><PlatformIcon platform="messenger" className="size-7" /></span>
                <span className="grid size-14 place-items-center rounded-2xl bg-telegram text-white shadow-lg ring-4 ring-paper"><PlatformIcon platform="telegram" className="size-7" /></span>
              </div>
              <h2 className="mt-5 text-lg font-semibold">All your chats, one inbox</h2>
              <p className="mt-1 max-w-sm text-sm text-muted">Pick a conversation to read and reply. Replies go back through the app the message came from.</p>
            </div>
          </div>
        )}
      </main>

      {showSettings && <SettingsPanel user={user} status={status} flash={flash} onClose={() => { setShowSettings(false); setFlash(null); }} onRefresh={loadStatus} onUserChange={setUser} />}
    </div>
  );
}

function RailButton({ active, onClick, label, badge, dot, children }: { active: boolean; onClick: () => void; label: string; badge?: number; dot?: "amber"; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className={`relative grid size-11 place-items-center rounded-xl transition ${active ? "bg-paper text-ink" : "text-muted hover:bg-paper"}`}>
      {children}
      {!!badge && <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{badge > 99 ? "99+" : badge}</span>}
      {dot && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-amber-500" />}
    </button>
  );
}

/** Uploads form data with progress (fetch can't report upload progress). Resolves to an error message or null. */
function postForm(url: string, form: FormData, onProgress: (p: number) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status === 401) {
        window.location.href = "/login";
        return resolve("Not signed in");
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(null);
      let msg = `Upload failed (${xhr.status}).`;
      try {
        msg = (JSON.parse(xhr.responseText) as { error?: string }).error ?? msg;
      } catch {
        /* not JSON */
      }
      resolve(msg);
    };
    xhr.onerror = () => resolve("Upload failed. Check your connection.");
    xhr.send(form);
  });
}

function ChatView({ conversation: c, messages, onBack }: { conversation: Conversation; messages?: Message[]; onBack: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const addFile = useRef<((f: File) => void) | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages?.length]);

  async function send(m: Outgoing, onProgress: (p: number) => void): Promise<string | null> {
    const url = `/api/conversations/${encodeURIComponent(c.id)}/messages`;
    if (m.file) {
      const form = new FormData();
      form.set("text", m.text);
      form.set("file", m.file, m.file.name);
      if (m.voice) form.set("voice", "1");
      if (m.duration) form.set("duration", String(m.duration));
      if (m.width && m.height) {
        form.set("width", String(m.width));
        form.set("height", String(m.height));
      }
      return postForm(url, form, onProgress);
    }
    const r = await api(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: m.text }) });
    return r.ok ? null : ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't send.";
  }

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

  return (
    // The whole chat (messages, header and message box) accepts a dropped file.
    <div {...dropProps} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-3">
        <button onClick={onBack} className="-ml-1 rounded-lg p-1 text-muted hover:bg-paper md:hidden" aria-label="Back">
          <Icon d={paths.back} />
        </button>
        <Avatar c={c} size="size-10" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{c.title}</div>
          <div className="truncate text-xs text-muted">{c.subtitle}</div>
        </div>
        <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${c.platform === "telegram" ? "bg-telegram/10 text-telegram" : "bg-messenger/10 text-messenger"}`}>
          <PlatformIcon platform={c.platform} className="size-3.5" />
          {platformName(c.platform)}
          {c.demo && <span className="text-muted">· sample</span>}
          {c.platform === "telegram" && !c.demo && <span className="opacity-70">· {c.source === "user" ? "account" : "bot"}</span>}
        </span>
      </header>

      <div ref={scroller} className={`scroll-thin relative flex-1 overflow-y-auto px-4 py-4 sm:px-8 ${dragging ? "bg-messenger/5 ring-2 ring-messenger/40 ring-inset" : ""}`}>
        {dragging && <div className="pointer-events-none sticky top-2 z-10 mx-auto w-fit rounded-full bg-white px-4 py-1.5 text-sm font-medium text-ink shadow">Drop to attach</div>}
        {!messages && <div className="py-10 text-center text-sm text-muted">Loading…</div>}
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
                  <span className="rounded-full bg-white px-3 py-1 text-[11px] font-medium text-muted shadow-sm">{dayLabel(m.at)}</span>
                </div>
              )}
              <div className={`animate-pop flex ${out ? "justify-end" : "justify-start"} ${groupedWithNext ? "mb-0.5" : "mb-3"}`}>
                <div className={`max-w-[78%] sm:max-w-[65%]`}>
                  {m.senderName && !out && (!prev || prev.senderName !== m.senderName || newDay) && <div className="mb-0.5 ml-3 text-[11px] font-medium text-muted">{m.senderName}</div>}
                  <div className={`rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm ${out ? `${outBubble} rounded-br-md` : "rounded-bl-md bg-white"} ${m.status === "failed" ? "opacity-60" : ""}`}>
                    {m.attachments?.map((a, k) => <AttachmentView key={k} a={a} out={out} />)}
                    {m.text && <p className="break-words whitespace-pre-wrap">{m.text}</p>}
                    <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] ${out ? "text-white/70" : "text-muted"}`}>
                      {new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      {out && m.status === "sending" && <Icon d={paths.clock} className="size-3" />}
                      {out && m.status === "sent" && <Icon d={paths.check} className="size-3" />}
                    </div>
                  </div>
                  {m.status === "failed" && (
                    <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-rose-600">
                      <Icon d={paths.alert} className="size-3.5" /> Not sent{m.error ? `: ${m.error}` : ""}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Composer key={c.id} platform={c.platform} demo={c.demo} onSend={send} fileRef={addFile} />
    </div>
  );
}
