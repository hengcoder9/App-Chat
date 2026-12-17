"use client";

import { useRef, useState } from "react";
import type { Access, AppStatus, Platform, PlatformStatus, SessionUser } from "@/lib/types";
import { signOut } from "./auth-client";
import { FacebookCard, TelegramAccountCard, rich } from "./ConnectCards";
import { Icon, PlatformIcon, paths, platformBg } from "./icons";
import { UserAvatar, toAvatarDataUrl } from "./UserAvatar";
import { KHMER_FONTS, currentKhmerFont, setKhmerFont, type KhmerFontId } from "./khmer-fonts";
import { PhoneTabBar } from "./PhoneTabBar";
import { setThemeChoice, themeChoice, type ThemeChoice } from "./theme";
import { PlanSettingsCard } from "./Plans";
import { LanguageSwitch } from "./LanguageSwitch";
import { useT } from "./LanguageProvider";
import { settings } from "@/lib/i18n/settings";
import { common } from "@/lib/i18n/common";

export function SettingsPanel({
  user,
  status,
  flash,
  access,
  onPlans,
  onClose,
  onRefresh,
  onUserChange,
}: {
  user: SessionUser;
  status: AppStatus | null;
  flash?: string | null;
  /** Members: their plan (a pill and a way to the plans). Not active: connecting new accounts is closed. */
  access?: Access | null;
  onPlans?: () => void;
  onClose: () => void;
  onRefresh: () => void;
  onUserChange: (u: SessionUser) => void;
}) {
  const t = useT();
  const locked = access ? !access.active : false;
  const origin = status?.publicUrl?.replace(/\/$/, "") || (typeof window !== "undefined" ? window.location.origin : "");

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="scroll-thin h-full w-full max-w-md overflow-y-auto bg-surface shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-line bg-surface px-5 py-4">
          <h2 className="truncate text-lg font-semibold">{t(settings.title)}</h2>
          <div className="flex shrink-0 items-center gap-1">
            <button onClick={onRefresh} className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-paper">{t(common.refresh)}</button>
            <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-paper" aria-label={t(common.close)}>
              <Icon d={paths.close} />
            </button>
          </div>
        </div>

        {/* Phones: the panel covers the inbox and its bottom menu, so it brings its own (room for it below the cards). */}
        <PhoneTabBar active="settings" isAdmin={user.role === "admin"} user={user} onChats={onClose} onPlan={onPlans} />
        <div className="space-y-4 p-5 pb-[calc(env(safe-area-inset-bottom,0px)+6rem)] sm:pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]">
          <AccountCard
            user={user}
            telegramConnected={!locked && Boolean(status?.telegramUser.accounts?.some((a) => a.connected && (a.ownerId === user.id || (!a.ownerId && user.role === "admin"))))}
            onUserChange={onUserChange}
          />
          <LanguageCard />
          <AppearanceCard />
          {access && access.role === "member" && onPlans && <PlanSettingsCard access={access} onPlans={onPlans} />}
          <TelegramAccountCard s={status?.telegramUser} isAdmin={user.role === "admin"} userId={user.id} locked={locked} onPlans={onPlans} onChanged={onRefresh} />
          <FacebookCard s={status?.messenger} isAdmin={user.role === "admin"} userId={user.id} locked={locked} onPlans={onPlans} flash={flash} webhook={`${origin}/api/webhooks/messenger`} onChanged={onRefresh} />
          {/* The bot is the app's, set up by an admin; only admins see its chats. */}
          {user.role === "admin" && <PlatformCard
            platform="telegram"
            title={t(settings.tgBotTitle)}
            s={status?.telegram}
            steps={[
              rich(t(settings.tgBotStep1), { botfather: <b>@BotFather</b>, newbot: <code>/newbot</code> }),
              rich(t(settings.tgBotStep2), { file: <code>.env.local</code>, var: <code>TELEGRAM_BOT_TOKEN</code>, cmd: <code>npm run dev</code> }),
              rich(t(settings.tgBotStep3), { polling: <code>TELEGRAM_MODE=polling</code>, webhook: <code>TELEGRAM_MODE=webhook</code>, publicUrl: <code>PUBLIC_URL</code> }),
              t(settings.tgBotStep4),
            ]}
            webhook={`${origin}/api/webhooks/telegram`}
          />}

          <KhmerFontPicker />
        </div>
      </div>
    </div>
  );
}

/** The app's language (English / ខ្មែរ), kept in the chating_lang cookie. */
function LanguageCard() {
  const t = useT();
  return (
    <section className="rounded-2xl border border-line p-4">
      <h3 className="font-semibold">{t(settings.language)}</h3>
      <p className="mt-1 text-sm text-muted">{t(settings.languageHint)}</p>
      <LanguageSwitch full className="mt-3" />
    </section>
  );
}

/** Light, dark, or the same as the device (components/theme.ts), on this device. */
function AppearanceCard() {
  const t = useT();
  const [choice, setChoice] = useState<ThemeChoice>(() => (typeof window === "undefined" ? "system" : themeChoice()));
  const options: { id: ThemeChoice; label: string; swatch: string }[] = [
    { id: "light", label: t(settings.themeLight), swatch: "bg-white border-gray-300" },
    { id: "dark", label: t(settings.themeDark), swatch: "bg-[#161b22] border-gray-600" },
    { id: "system", label: t(settings.themeSystem), swatch: "bg-[linear-gradient(135deg,#ffffff_50%,#161b22_50%)] border-gray-400" },
  ];
  return (
    <section className="rounded-2xl border border-line p-4">
      <h3 className="font-semibold">{t(settings.appearance)}</h3>
      <p className="mt-1 text-sm text-muted">{t(settings.appearanceHint)}</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            onClick={() => {
              setThemeChoice(o.id);
              setChoice(o.id);
            }}
            aria-pressed={choice === o.id}
            className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-medium transition ${choice === o.id ? "border-messenger bg-messenger/5 ring-1 ring-messenger/30 dark:bg-messenger/15" : "border-line hover:bg-paper"}`}
          >
            <span className={`size-7 rounded-full border ${o.swatch}`} />
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Which font Khmer text uses, on this device. Each choice previews in its own font. */
function KhmerFontPicker() {
  const t = useT();
  const [font, setFont] = useState<KhmerFontId>(() => (typeof document === "undefined" ? "kantumruy" : currentKhmerFont()));
  const varOf: Record<KhmerFontId, string> = { kantumruy: "--font-kantumruy", noto: "--font-noto-khmer", hanuman: "--font-hanuman", koh: "--font-koh-santepheap" };
  return (
    <section className="rounded-2xl border border-line p-4">
      <h3 className="font-semibold">{t(settings.khmerFont)}</h3>
      <p className="mt-1 text-sm text-muted">{t(settings.khmerFontHint)}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {KHMER_FONTS.map((f) => (
          <button
            key={f.id}
            onClick={() => {
              setKhmerFont(f.id);
              setFont(f.id);
            }}
            className={`rounded-xl border px-3 py-2 text-left transition ${font === f.id ? "border-messenger bg-messenger/5 ring-1 ring-messenger/30 dark:bg-messenger/15" : "border-line hover:bg-paper"}`}
          >
            <span className="block text-lg leading-snug" style={{ fontFamily: `var(${varOf[f.id]}), var(--font-inter)` }}>
              សួស្តី អរគុណ
            </span>
            <span className="block text-xs font-medium">{f.name}</span>
            <span className="block text-[11px] text-muted">{t(f.note)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function PlatformCard({ platform, title, s, steps, webhook, note }: { platform: Platform; title: string; s?: PlatformStatus; steps: React.ReactNode[]; webhook: string; note?: string }) {
  const t = useT();
  const state = !s ? "…" : t(s.connected ? settings.connected : s.configured ? settings.statusError : settings.notConnected);
  const color = !s ? "bg-gray-100 text-muted dark:bg-white/10" : s.connected ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : s.configured ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300" : "bg-gray-100 text-muted dark:bg-white/10";
  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <span className={`grid size-10 place-items-center rounded-xl text-white ${platformBg(platform)}`}>
          <PlatformIcon platform={platform} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{title}</h3>
          {s?.account && <div className="text-xs text-muted">{s.account}{s.mode ? ` · ${s.mode}` : ""}</div>}
        </div>
        <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${color}`}>{state}</span>
      </div>
      {s?.error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{s.error}</p>}
      {!s?.connected && (
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink/80 [&_code]:rounded [&_code]:bg-paper [&_code]:px-1 [&_code]:text-[12px]">
          {steps.map((st, i) => <li key={i}>{st}</li>)}
        </ol>
      )}
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
      <div className="mt-3">
        <div className="text-[11px] font-medium tracking-wide text-muted uppercase">{t(settings.webhookUrl)}</div>
        <code className="mt-1 block truncate rounded-lg bg-paper px-2.5 py-1.5 text-xs">{webhook}</code>
      </div>
    </section>
  );
}

type Msg = { ok: boolean; text: string } | null;

function AccountCard({ user, telegramConnected, onUserChange }: { user: SessionUser; telegramConnected: boolean; onUserChange: (u: SessionUser) => void }) {
  const t = useT();
  const [mode, setMode] = useState<"view" | "profile" | "password">("view");
  const [msg, setMsg] = useState<Msg>(null);

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <UserAvatar name={user.name} src={user.avatarUrl} className="size-12 text-sm" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{user.name}</div>
          <div className="truncate text-xs text-muted">{user.email} · {t(user.role === "admin" ? settings.roleAdmin : settings.roleMember)}</div>
        </div>
        <button onClick={() => void signOut()} className="shrink-0 whitespace-nowrap rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper">{t(common.signOut)}</button>
      </div>
      {user.bio && mode !== "profile" && <p className="mt-3 text-sm whitespace-pre-line text-ink/80">{user.bio}</p>}
      {msg && <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"}`}>{msg.text}</p>}
      {mode === "profile" && (
        <ProfileForm
          user={user}
          canUseTelegram={telegramConnected}
          onCancel={() => setMode("view")}
          onSaved={(u) => {
            onUserChange(u);
            setMode("view");
            setMsg({ ok: true, text: t(settings.profileSaved) });
          }}
        />
      )}
      {mode === "password" && <PasswordForm onCancel={() => setMode("view")} onDone={(m) => { setMsg(m); if (m.ok) setMode("view"); }} />}
      {mode === "view" && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
          <button onClick={() => { setMode("profile"); setMsg(null); }} className="text-xs font-medium text-messenger hover:underline">{t(settings.editProfile)}</button>
          <button onClick={() => { setMode("password"); setMsg(null); }} className="text-xs font-medium text-messenger hover:underline">{t(settings.changePassword)}</button>
        </div>
      )}
    </section>
  );
}

const input = "w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-messenger";
const label = "mb-1 block text-xs font-medium text-muted";

function ProfileForm({ user, canUseTelegram, onCancel, onSaved }: { user: SessionUser; canUseTelegram: boolean; onCancel: () => void; onSaved: (u: SessionUser) => void }) {
  const t = useT();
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
    if (file.size > 15 * 1024 * 1024) return setMsg({ ok: false, text: t(settings.photoTooLarge) });
    setBusy("photo");
    try {
      setAvatar(await toAvatarDataUrl(file));
    } catch {
      setMsg({ ok: false, text: t(settings.photoUnreadable) });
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
      if (!r.ok) return setMsg({ ok: false, text: j.error ?? t(settings.tgProfileFailed) });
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
      const got = [j.name && t(settings.fieldName), j.bio && t(settings.fieldAbout), photo && t(settings.fieldPhoto)].filter(Boolean).join(", ");
      const who = j.username ? ` (@${j.username})` : "";
      const filled = got ? t(settings.filledFrom, { fields: got, who }) : t(settings.filledNothing, { who });
      setMsg({
        ok: !photoFailed,
        text: [filled, photoFailed && t(settings.photoNotUsed), t(settings.checkThenSave)].filter(Boolean).join(" "),
      });
    } catch (e) {
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      setMsg({ ok: false, text: t(timedOut ? settings.tgProfileTimeout : settings.tgProfileFailed) });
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
      if (!r.ok || !j.user) return setMsg({ ok: false, text: j.error ?? t(settings.profileSaveFailed) });
      onSaved(j.user);
    } catch {
      setMsg({ ok: false, text: t(settings.profileSaveOffline) });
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
            {t(busy === "photo" ? common.loading : preview ? settings.changePhoto : settings.uploadPhoto)}
          </button>
          {preview && (
            <button type="button" disabled={!!busy} onClick={() => setAvatar(null)} className="rounded-lg px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-500/15">{t(settings.removePhoto)}</button>
          )}
        </div>
      </div>

      {canUseTelegram && (
        <button type="button" disabled={!!busy} onClick={() => void fillFromTelegram()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-telegram px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
          <PlatformIcon platform="telegram" className="size-4" />
          {t(busy === "telegram" ? settings.readingTgProfile : settings.fillFromTg)}
        </button>
      )}

      <div>
        <label htmlFor="pf-name" className={label}>{t(settings.name)}</label>
        <input id="pf-name" className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" required />
      </div>
      <div>
        <label htmlFor="pf-email" className={label}>{t(settings.emailLabel)}</label>
        <input id="pf-email" className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} autoComplete="email" required />
      </div>
      {emailChanged && (
        <div>
          <label htmlFor="pf-pass" className={label}>{t(settings.currentPasswordForEmail)}</label>
          <input id="pf-pass" className={input} type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
        </div>
      )}
      <div>
        <label htmlFor="pf-bio" className={label}>{t(settings.about)} <span className="font-normal">({bio.length}/300)</span></label>
        <textarea id="pf-bio" className={`${input} resize-none`} rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={300} placeholder={t(settings.aboutPlaceholder)} />
      </div>

      {msg && <p role="status" className={`rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"}`}>{msg.text}</p>}
      <div className="flex gap-2">
        <button disabled={!!busy} className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-on-ink disabled:opacity-50">{t(busy === "save" ? common.saving : common.save)}</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-xs text-muted hover:bg-paper">{t(common.cancel)}</button>
      </div>
    </form>
  );
}

function PasswordForm({ onCancel, onDone }: { onCancel: () => void; onDone: (m: { ok: boolean; text: string }) => void }) {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  async function change(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch("/api/auth/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ current, next }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      onDone(r.ok ? { ok: true, text: t(settings.passwordChanged) } : { ok: false, text: j.error ?? t(settings.passwordChangeFailed, { status: r.status }) });
      if (r.ok) {
        setCurrent("");
        setNext("");
      }
    } catch {
      onDone({ ok: false, text: t(common.cantReachServer) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={change} className="mt-3 space-y-2">
      <input className={input} type="password" placeholder={t(settings.currentPassword)} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      <input className={input} type="password" placeholder={t(settings.newPassword)} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={8} required />
      <div className="flex gap-2">
        <button disabled={busy} className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-on-ink disabled:opacity-50">{t(busy ? common.saving : settings.savePassword)}</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-xs text-muted hover:bg-paper">{t(common.cancel)}</button>
      </div>
    </form>
  );
}
