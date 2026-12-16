"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppStatus, TelegramLoginState } from "@/lib/types";
import { MessengerIcon, TelegramIcon } from "./icons";

const input = "w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-telegram focus:ring-4 focus:ring-telegram/10";
const code = "[&_code]:rounded [&_code]:bg-paper [&_code]:px-1 [&_code]:text-[12px]";

function Badge({ ok, text }: { ok: boolean; text: string }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${ok ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-muted"}`}>{text}</span>;
}

/* ---------------- Telegram: your own account ---------------- */

export function TelegramAccountCard({ s, isAdmin, onChanged }: { s?: AppStatus["telegramUser"]; isAdmin: boolean; onChanged: () => void }) {
  const [login, setLogin] = useState<TelegramLoginState>(s?.login ?? { step: "idle" });
  const [tab, setTab] = useState<"qr" | "phone">("qr");
  const [phone, setPhone] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      // A platform timeout or proxy error answers with a page, not JSON.
      const j = (await r.json().catch(() => null)) as (TelegramLoginState & { error?: string }) | null;
      if (id !== seqRef.current) return;
      if (!r.ok || !j) setError(j?.error ?? (r.status === 504 ? "Telegram took too long to answer. Try again." : `Telegram sign-in failed (${r.status}). Try again.`));
      else setLogin(j);
    } catch {
      if (id === seqRef.current) setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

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

  useEffect(() => {
    if (login.step === "done") onChanged();
  }, [login.step, onChanged]);

  useEffect(() => setValue(""), [login.step]);

  async function signOutTelegram() {
    if (!confirm("Sign this app out of your Telegram account? Its chats will be removed from the inbox (nothing is deleted on Telegram).")) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/telegram/account", { method: "DELETE" });
      // e.g. Telegram is busy: nothing was signed out, so say so and keep the account shown.
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        return setError(j?.error ?? `Couldn't sign out (${r.status}). Try again.`);
      }
      setLogin({ step: "idle" });
      onChanged();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-xl bg-telegram text-white"><TelegramIcon className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">Telegram account</h3>
          <div className="truncate text-xs text-muted">{s?.connected ? s.account : "Your personal chats, groups and channels"}</div>
        </div>
        <Badge ok={Boolean(s?.connected)} text={s?.connected ? "Connected" : "Not connected"} />
      </div>

      {s?.error && !s.connected && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{s.error}</p>}

      {!isAdmin ? (
        !s?.connected && <p className="mt-3 text-sm text-muted">Ask an admin to connect a Telegram account.</p>
      ) : !s?.available ? (
        <ol className={`mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink/80 ${code}`}>
          <li>Go to <b>my.telegram.org</b>, sign in, and open <b>API development tools</b>.</li>
          <li>Create an app (any name) and copy <b>api_id</b> and <b>api_hash</b>.</li>
          <li>Enter them in <a href="/admin" className="font-medium text-telegram underline">Admin → API apps</a> and press <b>Test connection</b>.</li>
          <li>Come back here and sign in with a QR code or your phone number.</li>
        </ol>
      ) : s.connected ? (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <p className="text-xs text-muted">New messages are fetched every few seconds while the inbox is open. Replies are sent as you.</p>
            <button onClick={signOutTelegram} disabled={busy} className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-60">{busy ? "Signing out…" : "Sign out"}</button>
          </div>
          {error && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
        </>
      ) : (
        <div className="mt-3">
          {!active && login.step !== "done" && (
            <>
              <div className="mb-3 grid grid-cols-2 rounded-lg bg-paper p-1 text-sm">
                {(["qr", "phone"] as const).map((t) => (
                  <button key={t} onClick={() => setTab(t)} className={`rounded-md py-1.5 font-medium transition ${tab === t ? "bg-white shadow-sm" : "text-muted"}`}>
                    {t === "qr" ? "QR code" : "Phone number"}
                  </button>
                ))}
              </div>
              {tab === "qr" ? (
                <button disabled={busy} onClick={() => post({ action: "start", method: "qr" })} className="w-full rounded-lg bg-telegram py-2 text-sm font-semibold text-white disabled:opacity-60">
                  {busy ? "Connecting…" : "Show QR code"}
                </button>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); void post({ action: "start", method: "phone", phone }); }} className="space-y-2">
                  <input className={input} type="tel" placeholder="+855 12 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" required />
                  <button disabled={busy} className="w-full rounded-lg bg-telegram py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Sending code…" : "Send code"}</button>
                </form>
              )}
            </>
          )}

          {login.step === "starting" && <p className="py-4 text-center text-sm text-muted">Talking to Telegram…</p>}

          {login.step === "qr" && login.qrSvg && (
            <div className="text-center">
              <div className="mx-auto w-52 rounded-xl border border-line bg-white p-2 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: login.qrSvg }} />
              <ol className="mt-3 list-decimal space-y-1 pl-5 text-left text-xs text-ink/80">
                <li>Open Telegram on your phone.</li>
                <li>Go to <b>Settings → Devices → Link Desktop Device</b>.</li>
                <li>Point your phone at this code. It refreshes by itself.</li>
              </ol>
            </div>
          )}

          {(login.step === "code" || login.step === "password") && (
            <form onSubmit={(e) => { e.preventDefault(); void post({ action: login.step, value }); }} className="space-y-2">
              <p className="text-sm">
                {login.step === "code"
                  ? <>Enter the code Telegram sent to your Telegram app{login.phone ? <> for <b>{login.phone}</b></> : ""}.</>
                  : <>Your account has two-step verification. Enter your cloud password{login.passwordHint ? <> (hint: <i>{login.passwordHint}</i>)</> : ""}.</>}
              </p>
              <input
                className={input}
                autoFocus
                type={login.step === "password" ? "password" : "text"}
                inputMode={login.step === "code" ? "numeric" : undefined}
                autoComplete={login.step === "code" ? "one-time-code" : "current-password"}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={login.step === "code" ? "12345" : "Password"}
                required
              />
              <button disabled={busy} className="w-full rounded-lg bg-telegram py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Checking…" : "Continue"}</button>
            </form>
          )}

          {(error || login.error) && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error || login.error}</p>}

          {active && (
            <button onClick={() => post({ action: "cancel" })} className="mt-2 w-full rounded-lg py-1.5 text-xs text-muted hover:bg-paper">Cancel</button>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            The session is stored encrypted on this server only. You can end it any time here or in Telegram under Settings → Devices.
          </p>
        </div>
      )}
    </section>
  );
}

/* ---------------- Facebook Messenger (Pages) ---------------- */

export function FacebookCard({ s, isAdmin, flash, webhook, onChanged }: { s?: AppStatus["messenger"]; isAdmin: boolean; flash?: string | null; webhook: string; onChanged: () => void }) {
  const ok = flash?.startsWith("ok:");

  const [error, setError] = useState<string | null>(null);

  async function disconnect(id: string, name: string) {
    if (!confirm(`Disconnect ${name}? Its chats will be removed from the inbox.`)) return;
    setError(null);
    try {
      const r = await fetch(`/api/messenger/pages/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? `Couldn't disconnect ${name} (${r.status}). Try again.`);
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
    onChanged();
  }

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-xl bg-messenger text-white"><MessengerIcon className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">Facebook Messenger</h3>
          <div className="truncate text-xs text-muted">{s?.connected ? s.account : "Messages to your Facebook Pages"}</div>
        </div>
        <Badge ok={Boolean(s?.connected)} text={s?.connected ? "Connected" : "Not connected"} />
      </div>

      {flash && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
          {ok ? `Connected: ${flash.slice(3)}. Recent conversations are being imported.` : flash}
        </p>
      )}
      {s?.error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{s.error}</p>}
      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

      {!!s?.pages.length && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {s.pages.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2">
              {p.picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.picture} alt="" className="size-8 rounded-full object-cover" />
              ) : (
                <span className="grid size-8 place-items-center rounded-full bg-messenger/10 text-messenger"><MessengerIcon className="size-4" /></span>
              )}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
              {isAdmin && <button onClick={() => disconnect(p.id, p.name)} className="text-xs text-rose-600 hover:underline">Disconnect</button>}
            </li>
          ))}
        </ul>
      )}

      {!isAdmin ? (
        !s?.connected && <p className="mt-3 text-sm text-muted">Ask an admin to connect your Facebook Pages.</p>
      ) : s?.oauthAvailable ? (
        <a href="/api/messenger/connect" className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#1877f2] py-2 text-sm font-semibold text-white hover:bg-[#166fe0]">
          <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden><path d="M24 12a12 12 0 1 0-13.9 11.9v-8.4h-3V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12Z" /></svg>
          {s.pages.length ? "Add or update Pages" : "Continue with Facebook"}
        </a>
      ) : (
        !s?.connected && (
          <ol className={`mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink/80 ${code}`}>
            <li>Create an app at <b>developers.facebook.com</b> (type <i>Business</i>) and add <b>Messenger</b> and <b>Facebook Login for Business</b>.</li>
            <li>Copy <b>App ID</b> and <b>App secret</b> (Settings → Basic) into <a href="/admin" className="font-medium text-messenger underline">Admin → API apps</a>.</li>
            <li>Add <code>{webhook.replace("/api/webhooks/messenger", "/api/messenger/callback")}</code> to the app's <b>Valid OAuth Redirect URIs</b>.</li>
            <li>A <b>Continue with Facebook</b> button appears here. Pick your Pages.</li>
          </ol>
        )
      )}

      <details className="mt-3 text-xs text-muted">
        <summary className="cursor-pointer select-none">Live messages need a webhook (one-time setup)</summary>
        <div className={`mt-2 space-y-1.5 ${code}`}>
          <p>In the Meta app → Messenger → Webhooks, set the callback URL to the address below (it must be public HTTPS, e.g. via <code>ngrok http 3000</code> + <code>PUBLIC_URL</code>) and the verify token to <code>MESSENGER_VERIFY_TOKEN</code>.</p>
          <code className="block truncate rounded-lg bg-paper px-2.5 py-1.5 text-ink">{webhook}</code>
          <p>Facebook only allows Pages, not personal Messenger accounts. Pages can reply within 24 hours of the person&apos;s last message.</p>
        </div>
      </details>
    </section>
  );
}
