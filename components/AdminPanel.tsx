"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "@/lib/types";
import { Icon, MessengerIcon, TelegramIcon, paths } from "./icons";
import { UserAvatar } from "./UserAvatar";
import { useBlockFileDrop } from "./useBlockFileDrop";

/**
 * GETs a JSON list for the admin page. Throws a plain-English message when the answer isn't one
 * (an { error } from the server, or a platform error page), so it is never put in place of the list.
 */
async function getList<T>(url: string): Promise<T[]> {
  let r: Response;
  try {
    r = await fetch(url, { cache: "no-store" });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection.");
  }
  if (r.status === 401) {
    window.location.href = "/login";
    throw new Error("Your session has ended. Sign in again.");
  }
  const j = (await r.json().catch(() => null)) as unknown;
  if (r.ok && Array.isArray(j)) return j as T[];
  if (r.status === 403) throw new Error("Only admins can see this.");
  throw new Error((j as { error?: string } | null)?.error ?? `Couldn't load this (${r.status}).`);
}

/** Sends a request and reads its JSON answer; a non-JSON answer (platform error page) becomes { error }. */
async function callJson(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; j: Record<string, unknown> & { error?: string } }> {
  try {
    const r = await fetch(url, init);
    if (r.status === 401) window.location.href = "/login";
    const j = (await r.json().catch(() => null)) as (Record<string, unknown> & { error?: string }) | null;
    return { ok: r.ok && j !== null, status: r.status, j: j ?? { error: r.status === 504 ? "The server took too long to answer. Try again." : `Failed (${r.status}).` } };
  } catch {
    return { ok: false, status: 0, j: { error: "Couldn't reach the server. Check your connection." } };
  }
}

interface Setting {
  key: string;
  group: "telegram-account" | "telegram-bot" | "facebook" | "app";
  label: string;
  help: string;
  secret: boolean;
  options?: string[];
  placeholder?: string;
  source: "admin" | "env" | "unset";
  hasValue: boolean;
  value: string;
}

interface AdminUser { id: string; email: string; name: string; role: "admin" | "member"; avatarUrl?: string; createdAt: number; you: boolean }

const GROUPS: { id: Setting["group"]; title: string; desc: string; icon: React.ReactNode; test?: "telegram-account" | "telegram-bot" | "facebook"; required?: string[] }[] = [
  { id: "telegram-account", title: "Telegram account app", desc: "Lets you sign in with your own Telegram account (QR code / phone). Get the values at my.telegram.org → API development tools.", icon: <span className="grid size-9 place-items-center rounded-xl bg-telegram text-white"><TelegramIcon className="size-5" /></span>, test: "telegram-account", required: ["TELEGRAM_API_ID", "TELEGRAM_API_HASH"] },
  { id: "facebook", title: "Meta app (Facebook Messenger)", desc: "Powers “Continue with Facebook” for Pages and checks webhook signatures. From developers.facebook.com → your app → Settings → Basic.", icon: <span className="grid size-9 place-items-center rounded-xl bg-messenger text-white"><MessengerIcon className="size-5" /></span>, test: "facebook", required: ["MESSENGER_APP_ID", "MESSENGER_APP_SECRET"] },
  { id: "telegram-bot", title: "Telegram bot (optional)", desc: "A bot from @BotFather. Its chats appear marked “bot”.", icon: <span className="grid size-9 place-items-center rounded-xl bg-telegram/15 text-telegram"><TelegramIcon className="size-5" /></span>, test: "telegram-bot", required: ["TELEGRAM_BOT_TOKEN"] },
  { id: "app", title: "App", desc: "General settings.", icon: <span className="grid size-9 place-items-center rounded-xl bg-ink text-white"><Icon d={paths.settings} className="size-5" /></span> },
];

const input = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none transition focus:border-messenger focus:ring-4 focus:ring-messenger/10";

export default function AdminPanel({ me }: { me: SessionUser }) {
  const [tab, setTab] = useState<"apps" | "users" | "data">("apps");
  useBlockFileDrop();
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3">
          <Link href="/" className="rounded-lg p-1.5 text-muted hover:bg-paper" aria-label="Back to inbox"><Icon d={paths.back} /></Link>
          <h1 className="flex-1 text-lg font-bold tracking-tight">Admin</h1>
          <span className="hidden text-xs text-muted sm:block">Signed in as {me.email}</span>
        </div>
        <nav className="mx-auto flex max-w-4xl gap-1 px-4">
          {([["apps", "API apps"], ["users", "Users"], ["data", "Data"]] as const).map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`border-b-2 px-3 py-2 text-sm font-medium transition ${tab === id ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}>{label}</button>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-4xl px-4 pt-6 pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)]">{tab === "apps" ? <ApiApps /> : tab === "users" ? <Users /> : <DataTab />}</main>
    </div>
  );
}

/* ---------------- API apps ---------------- */

function ApiApps() {
  const [settings, setSettings] = useState<Setting[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setSettings(await getList<Setting>("/api/admin/settings"));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (!settings) return <LoadState error={loadError} onRetry={() => void load()} />;
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">
        Values saved here are stored encrypted and take priority over <code className="rounded bg-white px-1">.env.local</code>. Secrets are never shown again after saving; leave a secret field empty to keep its current value.
      </p>
      {GROUPS.map((g) => (
        <GroupCard key={g.id} group={g} settings={settings.filter((s) => s.group === g.id)} onSaved={setSettings} />
      ))}
    </div>
  );
}

function GroupCard({ group, settings, onSaved }: { group: (typeof GROUPS)[number]; settings: Setting[]; onSaved: (s: Setting[]) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);

  const dirty = Object.keys(draft).length > 0;
  const configured = (group.required ?? []).every((k) => settings.find((s) => s.key === k)?.hasValue);

  async function send(changes: Record<string, string | null>) {
    setBusy("save");
    setMsg(null);
    try {
      const { ok, j } = await callJson("/api/admin/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ changes }) });
      // The answer to a save is the full settings list; anything else is an error.
      if (!ok || !Array.isArray(j)) {
        setErrors((j.errors as Record<string, string> | undefined) ?? {});
        setMsg({ ok: false, text: j.error ?? "Some values are not valid." });
        return false;
      }
      setErrors({});
      setDraft({});
      onSaved(j as unknown as Setting[]);
      setMsg({ ok: true, text: "Saved. Changes apply right away." });
      return true;
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    if (!group.test) return;
    if (dirty && !(await send(draft))) return;
    setBusy("test");
    try {
      const { j } = await callJson("/api/admin/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: group.test }) });
      setMsg({ ok: j.ok === true, text: String(j.message ?? j.error ?? "No answer from the test.") });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
      <div className="flex items-start gap-3">
        {group.icon}
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{group.title}</h2>
          <p className="text-sm text-muted">{group.desc}</p>
        </div>
        {group.test && (
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${configured ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-muted"}`}>{configured ? "Configured" : "Not set"}</span>
        )}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void send(draft); }} className="mt-4 grid gap-4 sm:grid-cols-2">
        {settings.map((s) => (
          <label key={s.key} className="block">
            <span className="mb-1 flex items-center gap-2 text-sm font-medium">
              {s.label}
              <SourceTag s={s} onClear={() => void send({ [s.key]: null })} />
            </span>
            {s.options ? (
              <select className={input} value={draft[s.key] ?? s.value ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}>
                {!s.value && <option value="">Default</option>}
                {s.options.map((o) => <option key={o}>{o}</option>)}
              </select>
            ) : (
              <input
                className={`${input} ${errors[s.key] ? "border-rose-400" : ""}`}
                type={s.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                placeholder={s.secret ? (s.hasValue ? `${s.value} (saved, type to replace)` : "Not set") : s.placeholder ?? ""}
                value={draft[s.key] ?? (s.secret ? "" : s.value)}
                onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}
              />
            )}
            <span className={`mt-1 block text-xs ${errors[s.key] ? "text-rose-600" : "text-muted"}`}>{errors[s.key] ?? s.help}</span>
          </label>
        ))}

        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <button disabled={!dirty || !!busy} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy === "save" ? "Saving…" : "Save"}</button>
          {group.test && (
            <button type="button" onClick={() => void test()} disabled={!!busy} className="rounded-lg border border-line px-4 py-2 text-sm font-medium hover:bg-paper disabled:opacity-40">
              {busy === "test" ? "Testing…" : dirty ? "Save & test" : "Test connection"}
            </button>
          )}
          {dirty && <button type="button" onClick={() => { setDraft({}); setErrors({}); }} className="px-2 text-sm text-muted hover:text-ink">Discard</button>}
          {msg && <span className={`text-sm ${msg.ok ? "text-emerald-700" : "text-rose-600"}`}>{msg.text}</span>}
        </div>
      </form>
    </section>
  );
}

function SourceTag({ s, onClear }: { s: Setting; onClear: () => void }) {
  if (s.source === "env") return <span className="rounded bg-paper px-1.5 py-0.5 text-[10px] font-medium text-muted" title="Value comes from .env.local">.env</span>;
  if (s.source === "admin")
    return (
      <button type="button" onClick={onClear} title="Remove the saved value and use .env.local again" className="rounded bg-messenger/10 px-1.5 py-0.5 text-[10px] font-medium text-messenger hover:bg-rose-50 hover:text-rose-600">
        saved · reset
      </button>
    );
  return null;
}

/* ---------------- Users ---------------- */

function Users() {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "member" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setUsers(await getList<AdminUser>("/api/admin/users"));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function call(url: string, method: string, body?: object, ok?: string) {
    setMsg(null);
    const r = await callJson(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    // Some answers have no body; only the status matters then.
    if (!r.ok && !(r.status >= 200 && r.status < 300)) {
      setMsg({ ok: false, text: r.j.error ?? "Failed" });
      return false;
    }
    if (ok) setMsg({ ok: true, text: ok });
    await load();
    return true;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await call("/api/admin/users", "POST", form, `Added ${form.email}. Share the password with them; they can change it in Settings.`)) {
      setForm({ name: "", email: "", password: "", role: "member" });
      setAdding(false);
    }
  }

  async function resetPassword(u: AdminUser) {
    const pw = prompt(`New password for ${u.email} (8+ characters). They will be signed out everywhere.`);
    if (pw) await call(`/api/admin/users/${u.id}`, "PATCH", { password: pw }, `Password changed for ${u.email}.`);
  }

  async function remove(u: AdminUser) {
    if (confirm(`Delete ${u.email}? They won't be able to sign in any more. Chats are not affected.`)) await call(`/api/admin/users/${u.id}`, "DELETE", undefined, `Deleted ${u.email}.`);
  }

  if (!users) return <LoadState error={loadError} onRetry={() => void load()} />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Everyone here shares the same inbox. <b>Admins</b> can also manage API apps, connected accounts and users.</p>
        {!adding && <button onClick={() => { setAdding(true); setMsg(null); }} className="shrink-0 rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white">Add user</button>}
      </div>

      {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{msg.text}</p>}

      {adding && (
        <form onSubmit={add} className="grid gap-3 rounded-2xl border border-line bg-white p-5 shadow-sm sm:grid-cols-2">
          <input className={input} placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className={input} type="email" required placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" />
          <input className={input} type="password" required minLength={8} placeholder="Temporary password (8+ characters)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
          <select className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="member">Member: inbox only</option>
            <option value="admin">Admin: full access</option>
          </select>
          <div className="flex gap-2 sm:col-span-2">
            <button className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white">Create user</button>
            <button type="button" onClick={() => setAdding(false)} className="px-2 text-sm text-muted hover:text-ink">Cancel</button>
          </div>
        </form>
      )}

      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <UserAvatar name={u.name} src={u.avatarUrl} className="size-9 text-xs" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{u.name} {u.you && <span className="font-normal text-muted">(you)</span>}</div>
              <div className="truncate text-xs text-muted">{u.email} · added {new Date(u.createdAt).toLocaleDateString()}</div>
            </div>
            <select
              value={u.role}
              disabled={u.you}
              title={u.you ? "You can't change your own role" : "Role"}
              onChange={(e) => void call(`/api/admin/users/${u.id}`, "PATCH", { role: e.target.value }, `${u.email} is now ${e.target.value === "admin" ? "an admin" : "a member"}.`)}
              className="rounded-lg border border-line bg-white px-2 py-1.5 text-xs disabled:opacity-60"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
            {!u.you && (
              <>
                <button onClick={() => void resetPassword(u)} className="rounded-lg px-2 py-1.5 text-xs text-muted hover:bg-paper hover:text-ink">Reset password</button>
                <button onClick={() => void remove(u)} className="rounded-lg px-2 py-1.5 text-xs text-rose-600 hover:bg-rose-50">Delete</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Loading…", or why the list couldn't load with a way to try again. */
/* ---------------- Data ---------------- */

interface DataInfo {
  chats: number;
  messages: number;
  files: { files: number; bytes: number };
  statsSince: number | null;
}

const mb = (bytes: number) => (bytes < 1e6 ? `${Math.max(0, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** What's stored, and actions that clear it. Each one asks for a second click before it runs. */
function DataTab() {
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    setError(null);
    const { ok, j } = await callJson("/api/admin/data", { cache: "no-store" });
    if (ok) setInfo(j as unknown as DataInfo);
    else setError(j.error ?? "Couldn't load the data summary.");
  }
  useEffect(() => {
    void load();
  }, []);

  async function run(action: string) {
    setConfirm(null);
    setBusy(action);
    setMsg(null);
    try {
      const { ok, j } = await callJson("/api/admin/data", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      setMsg({ ok, text: String(j.message ?? j.error ?? (ok ? "Done." : "That didn't work.")) });
      await load();
    } finally {
      setBusy(null);
    }
  }

  const actions: { id: string; title: string; what: React.ReactNode; button: string; danger: boolean; confirmText: string }[] = [
    {
      id: "chats",
      title: "Chats and messages",
      what: <>{info ? <><b>{info.chats}</b> chats, <b>{info.messages}</b> messages stored.</> : "…"} Telegram fetches your recent chats again within a minute (older history loads when you open a chat). Messenger brings back each Page&rsquo;s 25 most recent conversations; older Messenger and bot history is gone.</>,
      button: "Clear chats and messages",
      danger: true,
      confirmText: "Delete every stored chat and message? This can't be undone.",
    },
    {
      id: "media",
      title: "Stored photos and files",
      what: <>{info ? <><b>{info.files.files}</b> files, <b>{mb(info.files.bytes)}</b>.</> : "…"} Chat photos and Telegram photos, videos and voice notes download again when they&rsquo;re shown. Files you sent from here can&rsquo;t be opened any more.</>,
      button: "Clear stored files",
      danger: true,
      confirmText: "Delete every stored photo and file? Files you sent can't be recovered.",
    },
    {
      id: info?.statsSince ? "stats-all" : "stats",
      title: "Dashboard numbers",
      what: info?.statsSince ? <>Counting from <b>{new Date(info.statsSince).toLocaleString()}</b>. Messages before that are kept but not counted.</> : <>Start the dashboard&rsquo;s numbers fresh from now. Nothing is deleted: older messages just stop counting.</>,
      button: info?.statsSince ? "Count all messages again" : "Reset dashboard numbers",
      danger: false,
      confirmText: info?.statsSince ? "Count all stored messages on the dashboard again?" : "Start counting the dashboard from now?",
    },
  ];

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Your account, other users, connected Telegram and Facebook logins and API keys are never removed here.
      </p>
      {!info && <LoadState error={error} onRetry={() => void load()} />}
      {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{msg.text}</p>}
      {actions.map((a) => (
        <section key={a.id} className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="font-semibold">{a.title}</h2>
          <p className="mt-1 text-sm text-muted">{a.what}</p>
          {confirm === a.id ? (
            <div className={`mt-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm ${a.danger ? "bg-rose-50 text-rose-800" : "bg-paper"}`}>
              <span className="flex-1">{a.confirmText}</span>
              <button onClick={() => void run(a.id)} className={`rounded-lg px-3 py-1.5 font-semibold text-white ${a.danger ? "bg-rose-600 hover:bg-rose-700" : "bg-ink"}`}>Yes, {a.danger ? "delete" : "do it"}</button>
              <button onClick={() => setConfirm(null)} className="rounded-lg px-3 py-1.5 font-medium text-ink/70 hover:bg-white">Cancel</button>
            </div>
          ) : (
            <button
              disabled={!info || !!busy}
              onClick={() => setConfirm(a.id)}
              className={`mt-3 rounded-lg border px-3 py-1.5 text-sm font-medium disabled:opacity-40 ${a.danger ? "border-rose-200 text-rose-600 hover:bg-rose-50" : "border-line hover:bg-paper"}`}
            >
              {busy === a.id ? "Working…" : a.button}
            </button>
          )}
        </section>
      ))}
    </div>
  );
}

function LoadState({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  if (!error) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
      {error}
      <button onClick={onRetry} className="font-medium underline underline-offset-2">Try again</button>
    </p>
  );
}
