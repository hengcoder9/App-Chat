"use client";

import { useRef, useState } from "react";
import type { AppStatus, Platform, PlatformStatus, SessionUser } from "@/lib/types";
import { signOut } from "./auth-client";
import { FacebookCard, TelegramAccountCard } from "./ConnectCards";
import { Icon, PlatformIcon, paths, platformBg } from "./icons";
import { UserAvatar, toAvatarDataUrl } from "./UserAvatar";
import { KHMER_FONTS, currentKhmerFont, setKhmerFont, type KhmerFontId } from "./khmer-fonts";
import { PhoneTabBar } from "./PhoneTabBar";

export function SettingsPanel({ user, status, flash, onClose, onRefresh, onUserChange }: { user: SessionUser; status: AppStatus | null; flash?: string | null; onClose: () => void; onRefresh: () => void; onUserChange: (u: SessionUser) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const origin = status?.publicUrl?.replace(/\/$/, "") || (typeof window !== "undefined" ? window.location.origin : "");

  /** Runs a sample-chat action; the buttons come back even if the request fails. */
  async function demoCall(which: string, init: RequestInit) {
    setBusy(which);
    setSampleError(null);
    try {
      const r = await fetch("/api/demo", init);
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setSampleError(j?.error ?? `That didn't work (${r.status}). Try again.`);
      }
    } catch {
      setSampleError("Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(null);
    }
  }

  function simulate(platform: Platform) {
    return demoCall(platform, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform }) });
  }

  async function clearSamples() {
    if (!confirm("Remove all sample chats? Real chats are kept.")) return;
    await demoCall("clear", { method: "DELETE" });
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="scroll-thin h-full w-full max-w-md overflow-y-auto bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-line bg-white px-5 py-4">
          <h2 className="text-lg font-semibold">Settings</h2>
          <div className="flex items-center gap-1">
            <button onClick={onRefresh} className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-paper">Refresh</button>
            <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-paper" aria-label="Close">
              <Icon d={paths.close} />
            </button>
          </div>
        </div>

        {/* Phones: the panel covers the inbox and its bottom menu, so it brings its own (room for it below the cards). */}
        <PhoneTabBar active="settings" isAdmin={user.role === "admin"} user={user} onChats={onClose} />
        <div className="space-y-4 p-5 pb-[calc(env(safe-area-inset-bottom,0px)+6rem)] sm:pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]">
          <AccountCard
            user={user}
            telegramConnected={Boolean(status?.telegramUser.accounts?.some((a) => a.connected && (a.ownerId === user.id || (!a.ownerId && user.role === "admin"))))}
            onUserChange={onUserChange}
          />
          <TelegramAccountCard s={status?.telegramUser} isAdmin={user.role === "admin"} userId={user.id} onChanged={onRefresh} />
          <FacebookCard s={status?.messenger} isAdmin={user.role === "admin"} userId={user.id} flash={flash} webhook={`${origin}/api/webhooks/messenger`} onChanged={onRefresh} />
          {/* The bot is the app's, set up by an admin; only admins see its chats. */}
          {user.role === "admin" && <PlatformCard
            platform="telegram"
            title="Telegram bot (optional)"
            s={status?.telegram}
            steps={[
              <>Open <b>@BotFather</b> in Telegram, send <code>/newbot</code> and copy the token.</>,
              <>Put it in <code>.env.local</code> as <code>TELEGRAM_BOT_TOKEN</code> and restart <code>npm run dev</code>.</>,
              <>On localhost leave <code>TELEGRAM_MODE=polling</code>. In production set <code>TELEGRAM_MODE=webhook</code> and <code>PUBLIC_URL</code>.</>,
              <>Message your bot (or add it to a group). Chats show up here instantly.</>,
            ]}
            webhook={`${origin}/api/webhooks/telegram`}
          />}

          <KhmerFontPicker />

          {status?.demo && (
            <section className="rounded-2xl border border-line p-4">
              <h3 className="font-semibold">Sample chats</h3>
              <p className="mt-1 text-sm text-muted">
                Sample chats reply automatically, so you can try the inbox before connecting anything.
                {user.role === "admin" && <> Turn off with <code>DEMO_MODE=false</code>.</>}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button disabled={!!busy} onClick={() => simulate("messenger")} className="rounded-lg bg-messenger px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Simulate Messenger message</button>
                <button disabled={!!busy} onClick={() => simulate("telegram")} className="rounded-lg bg-telegram px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Simulate Telegram message</button>
                {/* Removing them removes them for everyone. */}
                {user.role === "admin" && (
                  <button disabled={!!busy} onClick={clearSamples} className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50">Remove sample chats</button>
                )}
              </div>
              {sampleError && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{sampleError}</p>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Which font Khmer text uses, on this device. Each choice previews in its own font. */
function KhmerFontPicker() {
  const [font, setFont] = useState<KhmerFontId>(() => (typeof document === "undefined" ? "kantumruy" : currentKhmerFont()));
  const varOf: Record<KhmerFontId, string> = { kantumruy: "--font-kantumruy", noto: "--font-noto-khmer", hanuman: "--font-hanuman", koh: "--font-koh-santepheap" };
  return (
    <section className="rounded-2xl border border-line p-4">
      <h3 className="font-semibold">Khmer font</h3>
      <p className="mt-1 text-sm text-muted">The font for Khmer text in chats, on this device.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {KHMER_FONTS.map((f) => (
          <button
            key={f.id}
            onClick={() => {
              setKhmerFont(f.id);
              setFont(f.id);
            }}
            className={`rounded-xl border px-3 py-2 text-left transition ${font === f.id ? "border-messenger bg-messenger/5 ring-1 ring-messenger/30" : "border-line hover:bg-paper"}`}
          >
            <span className="block text-lg leading-snug" style={{ fontFamily: `var(${varOf[f.id]}), var(--font-inter)` }}>
              សួស្តី អរគុណ
            </span>
            <span className="block text-xs font-medium">{f.name}</span>
            <span className="block text-[11px] text-muted">{f.note}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function PlatformCard({ platform, title, s, steps, webhook, note }: { platform: Platform; title: string; s?: PlatformStatus; steps: React.ReactNode[]; webhook: string; note?: string }) {
  const state = !s ? "…" : s.connected ? "Connected" : s.configured ? "Error" : "Not connected";
  const color = !s ? "bg-gray-100 text-muted" : s.connected ? "bg-emerald-50 text-emerald-700" : s.configured ? "bg-rose-50 text-rose-700" : "bg-gray-100 text-muted";
  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <span className={`grid size-10 place-items-center rounded-xl text-white ${platformBg(platform)}`}>
          <PlatformIcon platform={platform} className="size-5" />
        </span>
        <div className="flex-1">
          <h3 className="font-semibold">{title}</h3>
          {s?.account && <div className="text-xs text-muted">{s.account}{s.mode ? ` · ${s.mode}` : ""}</div>}
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${color}`}>{state}</span>
      </div>
      {s?.error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{s.error}</p>}
      {!s?.connected && (
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink/80 [&_code]:rounded [&_code]:bg-paper [&_code]:px-1 [&_code]:text-[12px]">
          {steps.map((st, i) => <li key={i}>{st}</li>)}
        </ol>
      )}
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
      <div className="mt-3">
        <div className="text-[11px] font-medium tracking-wide text-muted uppercase">Webhook URL</div>
        <code className="mt-1 block truncate rounded-lg bg-paper px-2.5 py-1.5 text-xs">{webhook}</code>
      </div>
    </section>
  );
}

type Msg = { ok: boolean; text: string } | null;

function AccountCard({ user, telegramConnected, onUserChange }: { user: SessionUser; telegramConnected: boolean; onUserChange: (u: SessionUser) => void }) {
  const [mode, setMode] = useState<"view" | "profile" | "password">("view");
  const [msg, setMsg] = useState<Msg>(null);

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <UserAvatar name={user.name} src={user.avatarUrl} className="size-12 text-sm" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{user.name}</div>
          <div className="truncate text-xs text-muted">{user.email} · {user.role === "admin" ? "Admin" : "Member"}</div>
        </div>
        <button onClick={() => void signOut()} className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper">Sign out</button>
      </div>
      {user.bio && mode !== "profile" && <p className="mt-3 text-sm whitespace-pre-line text-ink/80">{user.bio}</p>}
      {msg && <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{msg.text}</p>}
      {mode === "profile" && (
        <ProfileForm
          user={user}
          canUseTelegram={telegramConnected}
          onCancel={() => setMode("view")}
          onSaved={(u) => {
            onUserChange(u);
            setMode("view");
            setMsg({ ok: true, text: "Profile saved." });
          }}
        />
      )}
      {mode === "password" && <PasswordForm onCancel={() => setMode("view")} onDone={(m) => { setMsg(m); if (m.ok) setMode("view"); }} />}
      {mode === "view" && (
        <div className="mt-3 flex gap-4">
          <button onClick={() => { setMode("profile"); setMsg(null); }} className="text-xs font-medium text-messenger hover:underline">Edit profile</button>
          <button onClick={() => { setMode("password"); setMsg(null); }} className="text-xs font-medium text-messenger hover:underline">Change password</button>
        </div>
      )}
    </section>
  );
}

const input = "w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-messenger";
const label = "mb-1 block text-xs font-medium text-muted";

function ProfileForm({ user, canUseTelegram, onCancel, onSaved }: { user: SessionUser; canUseTelegram: boolean; onCancel: () => void; onSaved: (u: SessionUser) => void }) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [bio, setBio] = useState(user.bio ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  // undefined = keep the current photo, null = remove it, string = new photo (data URL)
  const [avatar, setAvatar] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<"save" | "telegram" | "photo" | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const emailChanged = email.trim().toLowerCase() !== user.email;
  const preview = avatar === undefined ? user.avatarUrl : avatar;

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setMsg(null);
    if (file.size > 15 * 1024 * 1024) return setMsg({ ok: false, text: "That photo is too large (15 MB max)." });
    setBusy("photo");
    try {
      setAvatar(await toAvatarDataUrl(file));
    } catch {
      setMsg({ ok: false, text: "Couldn't read that file. Use a JPEG, PNG or WebP photo." });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function fillFromTelegram() {
    setMsg(null);
    setBusy("telegram");
    try {
      const r = await fetch("/api/profile/telegram", { signal: AbortSignal.timeout(45_000) });
      const j = (await r.json().catch(() => ({}))) as { error?: string; name?: string; username?: string; bio?: string; photo?: string | null };
      if (!r.ok) return setMsg({ ok: false, text: j.error ?? "Couldn't read your Telegram profile." });
      // Convert the photo before touching the form, so the form changes all at once.
      let photo: string | undefined;
      let photoFailed = false;
      if (j.photo) {
        try {
          photo = await toAvatarDataUrl(await (await fetch(j.photo)).blob());
        } catch {
          photoFailed = true;
        }
      }
      if (j.name) setName(j.name);
      if (j.bio) setBio(j.bio);
      if (photo) setAvatar(photo);
      const got = [j.name && "name", j.bio && "about", photo && "photo"].filter(Boolean).join(", ");
      const who = j.username ? ` (@${j.username})` : "";
      setMsg({
        ok: !photoFailed,
        text: `Filled ${got || "nothing new"} from Telegram${who}.${photoFailed ? " Couldn't use the photo." : ""} Check it, then press Save.`,
      });
    } catch (e) {
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      setMsg({ ok: false, text: timedOut ? "Telegram didn't answer in time. Try again." : "Couldn't read your Telegram profile." });
    } finally {
      setBusy(null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy("save");
    try {
      const body: Record<string, unknown> = { name, bio };
      if (emailChanged) Object.assign(body, { email, currentPassword });
      if (avatar !== undefined) body.avatar = avatar;
      const r = await fetch("/api/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { error?: string; user?: SessionUser };
      if (!r.ok || !j.user) return setMsg({ ok: false, text: j.error ?? "Couldn't save your profile." });
      onSaved(j.user);
    } catch {
      setMsg({ ok: false, text: "Couldn't save your profile. Check your connection." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={save} className="mt-4 space-y-3 border-t border-line pt-4">
      <div className="flex items-center gap-3">
        <UserAvatar name={name || user.name} src={preview} className="size-16 text-lg" />
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
          <button type="button" disabled={!!busy} onClick={() => fileRef.current?.click()} className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper disabled:opacity-50">
            {busy === "photo" ? "Loading…" : preview ? "Change photo" : "Upload photo"}
          </button>
          {preview && (
            <button type="button" disabled={!!busy} onClick={() => setAvatar(null)} className="rounded-lg px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50">Remove photo</button>
          )}
        </div>
      </div>

      {canUseTelegram && (
        <button type="button" disabled={!!busy} onClick={() => void fillFromTelegram()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-telegram px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
          <PlatformIcon platform="telegram" className="size-4" />
          {busy === "telegram" ? "Reading your Telegram profile…" : "Fill from my Telegram profile"}
        </button>
      )}

      <div>
        <label htmlFor="pf-name" className={label}>Name</label>
        <input id="pf-name" className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" required />
      </div>
      <div>
        <label htmlFor="pf-email" className={label}>Email (used to sign in)</label>
        <input id="pf-email" className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} autoComplete="email" required />
      </div>
      {emailChanged && (
        <div>
          <label htmlFor="pf-pass" className={label}>Current password (needed to change your email)</label>
          <input id="pf-pass" className={input} type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
        </div>
      )}
      <div>
        <label htmlFor="pf-bio" className={label}>About <span className="font-normal">({bio.length}/300)</span></label>
        <textarea id="pf-bio" className={`${input} resize-none`} rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={300} placeholder="A line about you" />
      </div>

      {msg && <p role="status" className={`rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{msg.text}</p>}
      <div className="flex gap-2">
        <button disabled={!!busy} className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">{busy === "save" ? "Saving…" : "Save"}</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-xs text-muted hover:bg-paper">Cancel</button>
      </div>
    </form>
  );
}

function PasswordForm({ onCancel, onDone }: { onCancel: () => void; onDone: (m: { ok: boolean; text: string }) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  async function change(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch("/api/auth/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ current, next }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      onDone(r.ok ? { ok: true, text: "Password changed. Other devices were signed out." } : { ok: false, text: j.error ?? `Couldn't change the password (${r.status}).` });
      if (r.ok) {
        setCurrent("");
        setNext("");
      }
    } catch {
      onDone({ ok: false, text: "Couldn't reach the server. Check your connection." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={change} className="mt-3 space-y-2">
      <input className={input} type="password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      <input className={input} type="password" placeholder="New password (8+ characters)" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={8} required />
      <div className="flex gap-2">
        <button disabled={busy} className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">{busy ? "Saving…" : "Save password"}</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-xs text-muted hover:bg-paper">Cancel</button>
      </div>
    </form>
  );
}
