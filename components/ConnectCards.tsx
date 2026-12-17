"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { AppStatus, TelegramAccount, TelegramLoginState } from "@/lib/types";
import { formatDate, type Lang } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import { settings } from "@/lib/i18n/settings";
import { MessengerIcon, TelegramIcon } from "./icons";
import { useLang, useT } from "./LanguageProvider";

const input = "w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-telegram focus:ring-4 focus:ring-telegram/10";
const code = "[&_code]:rounded [&_code]:bg-paper [&_code]:px-1 [&_code]:text-[12px]";

type T = ReturnType<typeof useT>;

/**
 * A translated sentence with JSX in it: "{name}" placeholders in `text` (left by t()) are replaced by
 * `parts[name]`, so each language keeps its own word order. Plain text stays text (no HTML strings).
 */
export function rich(text: string, parts: Record<string, React.ReactNode>): React.ReactNode {
  return text.split(/(\{\w+\})/).map((seg, i) => {
    const m = /^\{(\w+)\}$/.exec(seg);
    return m && m[1] in parts ? <Fragment key={i}>{parts[m[1]]}</Fragment> : seg;
  });
}

/**
 * "Connected by Dara · 16 Dec": who connected an account and when, as far as it was recorded.
 * The name only for someone else's (an admin sees everyone's): on your own it tells you nothing.
 */
function ConnectedBy({ name: owner, at, mine }: { name?: string; at?: number; mine: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const name = mine ? undefined : owner;
  if (!name && !at) return null;
  const date = at ? new Date(at) : null;
  const when = date ? formatDate(lang, date, { day: "numeric", month: "short", ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }) : "";
  return (
    <div className="truncate text-[11px] text-muted/80">
      {name ? t(settings.connectedBy, { name }) : t(settings.connected)}
      {when ? ` · ${when}` : ""}
    </div>
  );
}

/** In place of "connect" while a member's plan has ended: their accounts stay, new ones wait for a plan. */
function LockedNote({ onPlans }: { onPlans?: () => void }) {
  const t = useT();
  return (
    <div className="mt-3 flex items-center gap-3 rounded-lg bg-paper px-3 py-2 text-xs text-ink/80">
      <span className="min-w-0 flex-1">{t(settings.planEndedLocked)}</span>
      {onPlans && (
        <button type="button" onClick={onPlans} className="min-h-11 shrink-0 rounded-lg px-2 font-semibold text-messenger hover:bg-surface">
          {t(settings.seePlans)}
        </button>
      )}
    </div>
  );
}

function Badge({ ok, text }: { ok: boolean; text: string }) {
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-gray-100 text-muted dark:bg-white/10"}`}>{text}</span>;
}

/* ---------------- Telegram: your own account ---------------- */

/**
 * Everyone connects their own accounts; members only see theirs (the server sends just those). The person
 * who connected an account, or an admin, may sign it out.
 */
export function TelegramAccountCard({ s, isAdmin, userId, locked, onPlans, onChanged }: { s?: AppStatus["telegramUser"]; isAdmin: boolean; userId: string; locked?: boolean; onPlans?: () => void; onChanged: () => void }) {
  const [login, setLogin] = useState<TelegramLoginState>(s?.login ?? { step: "idle" });
  const [tab, setTab] = useState<"qr" | "phone">("qr");
  const [phone, setPhone] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The account being signed out. */
  const [busyId, setBusyId] = useState<string | null>(null);
  /** The sign-in form is open to add one more account. */
  const [adding, setAdding] = useState(false);
  const t = useT();

  const active = ["starting", "qr", "code", "password"].includes(login.step);
  /** Number of the latest sign-in request: an older answer arriving late must not change the step. */
  const seqRef = useRef(0);
  const busyRef = useRef(false);

  const post = useCallback(async (body: object) => {
    const id = ++seqRef.current;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/telegram/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (r.status === 401) return void (window.location.href = "/login");
      if (r.status === 402) return void (id === seqRef.current && setError(t(settings.planEnded)));
      // A platform timeout or proxy error answers with a page, not JSON.
      const j = (await r.json().catch(() => null)) as (TelegramLoginState & { error?: string }) | null;
      if (id !== seqRef.current) return;
      if (!r.ok || !j) setError(j?.error ?? (r.status === 504 ? t(settings.tgTooSlow) : t(settings.tgSignInFailed, { status: r.status })));
      else setLogin(j);
    } catch {
      if (id === seqRef.current) setError(t(common.cantReachServer));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [t]);

  // Follow the sign-in while it's in progress: one check at a time, none while a step is being sent.
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (!busyRef.current) {
        const id = ++seqRef.current;
        try {
          const r = await fetch("/api/telegram/login");
          const j = r.ok ? ((await r.json().catch(() => null)) as TelegramLoginState | null) : null;
          if (j && !stopped && id === seqRef.current) setLogin(j);
        } catch {
          // A missed check is fine: the next one follows.
        }
      }
      // Each check of a QR code is a fresh connection to Telegram, so not too often.
      if (!stopped) timer = setTimeout(() => void check(), 2500);
    };
    timer = setTimeout(() => void check(), 2500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active]);

  // Signed in: show the new account in the list, and close the form.
  useEffect(() => {
    if (login.step !== "done") return;
    onChanged();
    setAdding(false);
    setLogin({ step: "idle" });
  }, [login.step, onChanged]);

  useEffect(() => setValue(""), [login.step]);

  async function signOutTelegram(a: TelegramAccount) {
    const name = a.name ?? t(settings.tgThisAccount);
    const ask = t(a.connected ? settings.tgSignOutAsk : settings.tgRemoveAsk, { name });
    if (!confirm(ask)) return;
    setBusyId(a.id);
    setError(null);
    try {
      const r = await fetch(`/api/telegram/account?id=${encodeURIComponent(a.id)}`, { method: "DELETE" });
      // e.g. Telegram is busy: nothing was signed out, so say so and keep the account shown.
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        return setError(j?.error ?? t(settings.tgSignOutFailed, { status: r.status }));
      }
      onChanged();
    } catch {
      setError(t(common.cantReachServer));
    } finally {
      setBusyId(null);
    }
  }

  const accounts = s?.accounts ?? [];
  const live = accounts.filter((a) => a.connected);
  const showForm = accounts.length === 0 || adding || active;

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-telegram text-white"><TelegramIcon className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{t(settings.tgAccounts)}</h3>
          <div className="truncate text-xs text-muted">{live.length ? t(live.length > 1 ? settings.tgAccountsMany : settings.tgAccountsOne, { count: live.length }) : t(settings.tgAccountsHint)}</div>
        </div>
        <Badge ok={live.length > 0} text={t(live.length ? settings.connected : settings.notConnected)} />
      </div>

      {accounts.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {accounts.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className={`size-2 shrink-0 rounded-full ${a.connected ? "bg-emerald-500" : "bg-amber-500"}`} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{a.name ?? t(settings.tgAccountFallback)}</div>
                <div className={`text-xs ${a.connected && !a.syncError ? "text-muted" : "text-amber-700 dark:text-amber-400"}`}>
                  {a.connected ? a.syncError ?? t(settings.tgAccountLive) : a.error ?? t(settings.tgAccountSignedOut)}
                </div>
                <ConnectedBy name={a.ownerName} at={a.connectedAt} mine={a.ownerId === userId} />
              </div>
              {(isAdmin || a.ownerId === userId) && (
                <button
                  onClick={() => void signOutTelegram(a)}
                  disabled={busyId !== null}
                  className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-60 dark:text-rose-400 dark:hover:bg-rose-500/15"
                >
                  {busyId === a.id ? t(settings.signingOut) : t(a.connected ? common.signOut : common.remove)}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {s?.error && !accounts.length && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">{s.error}</p>}
      {error && !showForm && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{error}</p>}

      {locked && !active ? (
        <LockedNote onPlans={onPlans} />
      ) : !s?.available && !isAdmin ? (
        <p className="mt-3 text-sm text-muted">{t(settings.tgNotSetUp, { path: t(settings.adminApiApps) })}</p>
      ) : !s?.available ? (
        <ol className={`mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink/80 ${code}`}>
          <li>{rich(t(settings.tgSetupStep1), { site: <b>my.telegram.org</b>, tools: <b>API development tools</b> })}</li>
          <li>{rich(t(settings.tgSetupStep2), { apiId: <b>api_id</b>, apiHash: <b>api_hash</b> })}</li>
          <li>{rich(t(settings.tgSetupStep3), { link: <a href="/admin" className="font-medium text-telegram underline">{t(settings.adminApiApps)}</a>, test: <b>{t(settings.adminTestConnection)}</b> })}</li>
          <li>{t(settings.tgSetupStep4)}</li>
        </ol>
      ) : !showForm ? (
        <button onClick={() => { setAdding(true); setError(null); }} className="mt-3 w-full rounded-lg border border-dashed border-telegram/50 px-2 py-2 text-sm font-semibold text-telegram hover:bg-telegram/5">
          {t(settings.tgAddAnotherFull)}
        </button>
      ) : (
        <div className="mt-3">
          {accounts.length > 0 && !active && (
            <div className="mb-2 flex items-center justify-between">
              <span className="min-w-0 truncate text-sm font-medium">{t(settings.tgAddAnother)}</span>
              <button onClick={() => { setAdding(false); setError(null); }} className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted hover:bg-paper">{t(common.cancel)}</button>
            </div>
          )}
          {!active && login.step !== "done" && (
            <>
              <div className="mb-3 grid grid-cols-2 rounded-lg bg-paper p-1 text-sm">
                {(["qr", "phone"] as const).map((k) => (
                  <button key={k} onClick={() => setTab(k)} className={`rounded-md py-1.5 font-medium transition ${tab === k ? "bg-surface shadow-sm" : "text-muted"}`}>
                    {t(k === "qr" ? settings.qrCode : settings.phoneNumber)}
                  </button>
                ))}
              </div>
              {tab === "qr" ? (
                <button disabled={busy} onClick={() => post({ action: "start", method: "qr" })} className="w-full rounded-lg bg-telegram py-2 text-sm font-semibold text-white disabled:opacity-60">
                  {t(busy ? settings.connecting : settings.showQr)}
                </button>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); void post({ action: "start", method: "phone", phone }); }} className="space-y-2">
                  <input className={input} type="tel" placeholder="+855 12 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" required />
                  <button disabled={busy} className="w-full rounded-lg bg-telegram py-2 text-sm font-semibold text-white disabled:opacity-60">{t(busy ? settings.sendingCode : settings.sendCode)}</button>
                </form>
              )}
            </>
          )}

          {login.step === "starting" && <p className="py-4 text-center text-sm text-muted">{t(settings.talkingToTelegram)}</p>}

          {login.step === "qr" && login.qrSvg && (
            <div className="text-center">
              <div className="mx-auto w-52 rounded-xl border border-line bg-white p-2 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: login.qrSvg }} />
              <ol className="mt-3 list-decimal space-y-1 pl-5 text-left text-xs text-ink/80">
                <li>{t(settings.qrStep1)}</li>
                <li>{rich(t(settings.qrStep2), { path: <b>Settings → Devices → Link Desktop Device</b> })}</li>
                <li>{t(settings.qrStep3)}</li>
              </ol>
            </div>
          )}

          {(login.step === "code" || login.step === "password") && (
            <form onSubmit={(e) => { e.preventDefault(); void post({ action: login.step, value }); }} className="space-y-2">
              <p className="text-sm">
                {login.step === "code"
                  ? login.phone
                    ? rich(t(settings.codePromptPhone), { phone: <b>{login.phone}</b> })
                    : t(settings.codePrompt)
                  : login.passwordHint
                    ? rich(t(settings.passwordPromptHint), { hint: <i>{login.passwordHint}</i> })
                    : t(settings.passwordPrompt)}
              </p>
              <input
                className={input}
                autoFocus
                type={login.step === "password" ? "password" : "text"}
                inputMode={login.step === "code" ? "numeric" : undefined}
                autoComplete={login.step === "code" ? "one-time-code" : "current-password"}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={login.step === "code" ? "12345" : t(settings.password)}
                required
              />
              <button disabled={busy} className="w-full rounded-lg bg-telegram py-2 text-sm font-semibold text-white disabled:opacity-60">{t(busy ? settings.checking : settings.continue)}</button>
            </form>
          )}

          {(error || login.error) && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{error || login.error}</p>}

          {active && (
            <button onClick={() => post({ action: "cancel" })} className="mt-2 w-full rounded-lg py-1.5 text-xs text-muted hover:bg-paper">{t(common.cancel)}</button>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            {t(settings.tgSessionNote, { path: "Settings → Devices" })}
            {accounts.length > 0 && ` ${t(settings.tgMultiNote)}`}
          </p>
        </div>
      )}
    </section>
  );
}

/* ---------------- Facebook Messenger (Pages) ---------------- */

/** "3 min ago" style time. */
function ago(t: T, lang: Lang, at?: number) {
  if (!at) return "";
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return t(settings.justNow);
  if (s < 3600) return t(settings.minAgo, { n: Math.round(s / 60) });
  if (s < 86_400) return t(settings.hoursAgo, { n: Math.round(s / 3600) });
  return formatDate(lang, at, { day: "numeric", month: "short" });
}

/** A value to paste into the Meta app, with a copy button. */
function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  return (
    <div className="mt-1.5">
      <div className="text-[11px] font-medium text-muted">{label}</div>
      <div className="mt-0.5 flex items-center gap-1.5">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-paper px-2.5 py-1.5 text-[12px] text-ink">{shown ? value : "•".repeat(Math.min(24, value.length))}</code>
        {secret && (
          <button onClick={() => setShown((v) => !v)} className="shrink-0 rounded-lg px-2 py-1.5 text-[11px] text-muted hover:bg-paper">{t(shown ? common.hide : common.show)}</button>
        )}
        <button
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="shrink-0 rounded-lg border border-line px-2 py-1 text-[11px] font-medium hover:bg-paper"
        >
          {t(copied ? common.copied : common.copy)}
        </button>
      </div>
    </div>
  );
}

/** One step of the Messenger setup checklist. */
function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${done ? "bg-emerald-500 text-white" : "bg-paper text-muted ring-1 ring-line"}`}>{done ? "✓" : n}</span>
      <div className="min-w-0 flex-1">
        <div className={`text-sm font-medium ${done ? "text-ink/70" : "text-ink"}`}>{title}</div>
        {children && <div className="text-xs text-muted">{children}</div>}
      </div>
    </li>
  );
}

function ContinueWithFacebook({ again }: { again: boolean }) {
  const t = useT();
  return (
    <a href="/api/messenger/connect" className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#1877f2] py-2 text-sm font-semibold text-white hover:bg-[#166fe0]">
      <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden><path d="M24 12a12 12 0 1 0-13.9 11.9v-8.4h-3V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12Z" /></svg>
      {t(again ? settings.fbAddOrUpdate : settings.fbContinue)}
    </a>
  );
}

/** As with Telegram: everyone connects their own Pages; the owner or an admin manages each. The setup checklist is for admins. */
export function FacebookCard({
  s,
  isAdmin,
  userId,
  locked,
  onPlans,
  flash,
  webhook,
  onChanged,
}: {
  s?: AppStatus["messenger"];
  isAdmin: boolean;
  userId: string;
  locked?: boolean;
  onPlans?: () => void;
  flash?: string | null;
  webhook: string;
  onChanged: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const ok = flash?.startsWith("ok:");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);

  async function disconnect(id: string, name: string) {
    if (!confirm(t(settings.fbDisconnectAsk, { name }))) return;
    setError(null);
    try {
      const r = await fetch(`/api/messenger/pages/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? t(settings.fbDisconnectFailed, { name, status: r.status }));
      }
    } catch {
      setError(t(common.cantReachServer));
    }
    onChanged();
  }

  /** Asks Facebook whether the Page still works and gets its messages; subscribes it again if not. */
  async function check(id: string) {
    setChecking(id);
    setError(null);
    try {
      const r = await fetch(`/api/messenger/pages/${encodeURIComponent(id)}`, { method: "POST" });
      if (r.status === 402) return setError(t(settings.planEnded));
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? t(settings.fbCheckFailed, { status: r.status }));
      }
    } catch {
      setError(t(common.cantReachServer));
    } finally {
      setChecking(null);
      onChanged();
    }
  }

  const pages = s?.pages ?? [];
  const setup = s?.setup;
  const callback = webhook.replace("/api/webhooks/messenger", "/api/messenger/callback");
  const pagesOk = pages.length > 0 && pages.every((p) => p.subscribed !== false && !p.tokenError);
  const allDone = Boolean(setup?.app && setup.verifiedAt && pagesOk && setup.lastEventAt);
  const [showSteps, setShowSteps] = useState(!allDone);

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-messenger text-white"><MessengerIcon className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">Facebook Messenger</h3>
          <div className="truncate text-xs text-muted">{s?.connected ? s.account : t(settings.fbHint)}</div>
        </div>
        <Badge ok={Boolean(s?.connected)} text={t(s?.connected ? (pagesOk ? settings.connected : settings.needsAttention) : settings.notConnected)} />
      </div>

      {flash && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"}`}>
          {ok ? flash.slice(3) : flash}
        </p>
      )}
      {s?.error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{s.error}</p>}
      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{error}</p>}

      {pages.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {pages.map((p) => {
            const problem = p.tokenError ?? (p.subscribed === false ? (p.subscribeError ? t(settings.fbNotGettingDetail, { detail: p.subscribeError }) : t(settings.fbNotGetting)) : undefined);
            return (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                {p.picture ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.picture} alt="" className="size-8 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-messenger/10 text-messenger"><MessengerIcon className="size-4" /></span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className={`text-xs ${problem ? "text-rose-600 dark:text-rose-400" : "text-muted"}`}>
                    {problem ?? (p.subscribed ? `${t(settings.fbReceiving)}${p.checkedAt ? ` · ${t(settings.fbCheckedAgo, { ago: ago(t, lang, p.checkedAt) })}` : ""}` : t(settings.fbNotChecked))}
                  </div>
                  <ConnectedBy name={p.connectedByName} at={p.connectedAt} mine={p.connectedBy === userId} />
                </div>
                {(isAdmin || p.connectedBy === userId) && (
                  <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                    {p.tokenError ? (
                      <a href="/api/messenger/connect" className="text-xs font-medium text-messenger hover:underline">{t(settings.fbReconnect)}</a>
                    ) : (
                      <button onClick={() => void check(p.id)} disabled={checking !== null} className="text-xs font-medium text-messenger hover:underline disabled:opacity-50">
                        {t(checking === p.id ? settings.checking : settings.fbCheckFix)}
                      </button>
                    )}
                    <button onClick={() => void disconnect(p.id, p.name)} className="text-xs text-rose-600 hover:underline dark:text-rose-400">{t(settings.fbDisconnect)}</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {locked ? (
        <LockedNote onPlans={onPlans} />
      ) : !isAdmin ? (
        s?.oauthAvailable ? (
          <ContinueWithFacebook again={pages.length > 0} />
        ) : (
          <p className="mt-3 text-sm text-muted">{t(settings.fbNotSetUp, { path: t(settings.adminApiApps) })}</p>
        )
      ) : (
        <>
          {s?.oauthAvailable && <ContinueWithFacebook again={pages.length > 0} />}

          <div className="mt-3 rounded-xl bg-paper/60 p-3">
            <button onClick={() => setShowSteps((v) => !v)} className="flex w-full items-center justify-between text-left text-sm font-semibold">
              <span className="min-w-0">{t(allDone ? settings.fbSetupComplete : settings.fbSetupChecklist)}</span>
              <span className="shrink-0 pl-2 text-xs font-normal text-muted">{t(showSteps ? common.hide : common.show)}</span>
            </button>
            {showSteps && (
              <ol className={`mt-3 space-y-3 ${code}`}>
                <Step n={1} done={Boolean(setup?.app)} title={t(settings.fbStep1Title)}>
                  {rich(t(settings.fbStep1), {
                    site: <b>developers.facebook.com</b>,
                    useCase: <i>Engage with customers on Messenger</i>,
                    type: <i>Business</i>,
                    appId: <b>App ID</b>,
                    secret: <b>App secret</b>,
                    link: <a href="/admin" className="font-medium text-messenger underline">{t(settings.adminApiApps)}</a>,
                  })}
                </Step>
                <Step n={2} done={pages.length > 0} title={t(settings.fbStep2Title)}>
                  {rich(t(settings.fbStep2), { path: <b>Facebook Login for Business → Settings → Valid OAuth Redirect URIs</b> })}
                  <CopyField label="Redirect URI" value={callback} />
                </Step>
                <Step n={3} done={Boolean(setup?.verifiedAt)} title={t(settings.fbStep3Title)}>
                  {rich(t(settings.fbStep3), {
                    path: <b>Messenger → Messenger API settings → Configure webhooks</b>,
                    verify: <b>Verify and save</b>,
                    m1: <code>messages</code>,
                    m2: <code>message_echoes</code>,
                    m3: <code>messaging_postbacks</code>,
                  })}
                  <CopyField label="Callback URL" value={webhook} />
                  {setup?.verifyToken ? <CopyField label="Verify token" value={setup.verifyToken} secret /> : <p className="mt-1.5 text-rose-600 dark:text-rose-400">{t(settings.fbNoVerifyToken)}</p>}
                  <p className={`mt-1.5 ${setup?.verifiedAt ? "text-emerald-700 dark:text-emerald-400" : ""}`}>{setup?.verifiedAt ? t(settings.fbVerified, { ago: ago(t, lang, setup.verifiedAt) }) : t(settings.fbNotVerified)}</p>
                </Step>
                <Step n={4} done={pagesOk} title={t(settings.fbStep4Title)}>
                  {rich(t(settings.fbStep4), { button: <b>{t(settings.fbContinue)}</b> })}
                </Step>
                <Step n={5} done={Boolean(setup?.lastEventAt)} title={t(settings.fbStep5Title)}>
                  {setup?.lastEventAt ? <span className="text-emerald-700 dark:text-emerald-400">{t(settings.fbLastFromMeta, { ago: ago(t, lang, setup.lastEventAt) })}</span> : t(settings.fbSendTest)}
                </Step>
              </ol>
            )}
            {showSteps && (
              <p className="mt-3 border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
                {rich(t(settings.fbDevNote), { dev: <b>Development</b>, live: <b>Live</b>, advanced: <b>Advanced access</b>, perm: <code>pages_messaging</code> })}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
