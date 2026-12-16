"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppStatus, TelegramAccount, TelegramLoginState } from "@/lib/types";
import { MessengerIcon, TelegramIcon } from "./icons";

const input = "w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-telegram focus:ring-4 focus:ring-telegram/10";
const code = "[&_code]:rounded [&_code]:bg-paper [&_code]:px-1 [&_code]:text-[12px]";

/**
 * "Connected by Dara · 16 Dec": who connected an account and when, as far as it was recorded.
 * The name only for someone else's (an admin sees everyone's): on your own it tells you nothing.
 */
function ConnectedBy({ name: owner, at, mine }: { name?: string; at?: number; mine: boolean }) {
  const name = mine ? undefined : owner;
  if (!name && !at) return null;
  const date = at ? new Date(at) : null;
  const when = date?.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  return (
    <div className="truncate text-[11px] text-muted/80">
      {name ? `Connected by ${name}` : "Connected"}
      {when ? ` · ${when}` : ""}
    </div>
  );
}

function Badge({ ok, text }: { ok: boolean; text: string }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${ok ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-muted"}`}>{text}</span>;
}

/* ---------------- Telegram: your own account ---------------- */

/**
 * Everyone connects their own accounts; members only see theirs (the server sends just those). The person
 * who connected an account, or an admin, may sign it out.
 */
export function TelegramAccountCard({ s, isAdmin, userId, onChanged }: { s?: AppStatus["telegramUser"]; isAdmin: boolean; userId: string; onChanged: () => void }) {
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

  // Signed in: show the new account in the list, and close the form.
  useEffect(() => {
    if (login.step !== "done") return;
    onChanged();
    setAdding(false);
    setLogin({ step: "idle" });
  }, [login.step, onChanged]);

  useEffect(() => setValue(""), [login.step]);

  async function signOutTelegram(a: TelegramAccount) {
    const name = a.name ?? "this Telegram account";
    const ask = a.connected
      ? `Sign this app out of ${name}? Its chats will be removed from the inbox (nothing is deleted on Telegram).`
      : `Remove ${name} and its chats from the inbox? (Nothing is deleted on Telegram.)`;
    if (!confirm(ask)) return;
    setBusyId(a.id);
    setError(null);
    try {
      const r = await fetch(`/api/telegram/account?id=${encodeURIComponent(a.id)}`, { method: "DELETE" });
      // e.g. Telegram is busy: nothing was signed out, so say so and keep the account shown.
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        return setError(j?.error ?? `Couldn't sign out (${r.status}). Try again.`);
      }
      onChanged();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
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
          <h3 className="font-semibold">Telegram accounts</h3>
          <div className="truncate text-xs text-muted">{live.length ? `${live.length} account${live.length > 1 ? "s" : ""} connected` : "Your personal chats, groups and channels"}</div>
        </div>
        <Badge ok={live.length > 0} text={live.length ? "Connected" : "Not connected"} />
      </div>

      {accounts.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {accounts.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className={`size-2 shrink-0 rounded-full ${a.connected ? "bg-emerald-500" : "bg-amber-500"}`} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{a.name ?? "Telegram account"}</div>
                <div className={`text-xs ${a.connected && !a.syncError ? "text-muted" : "text-amber-700"}`}>
                  {a.connected ? a.syncError ?? "Connected · replies are sent as this account" : a.error ?? "Signed out. Sign in again with the same account to restore it."}
                </div>
                <ConnectedBy name={a.ownerName} at={a.connectedAt} mine={a.ownerId === userId} />
              </div>
              {(isAdmin || a.ownerId === userId) && (
                <button
                  onClick={() => void signOutTelegram(a)}
                  disabled={busyId !== null}
                  className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-60"
                >
                  {busyId === a.id ? "Signing out…" : a.connected ? "Sign out" : "Remove"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {s?.error && !accounts.length && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{s.error}</p>}
      {error && !showForm && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

      {!s?.available && !isAdmin ? (
        <p className="mt-3 text-sm text-muted">Telegram sign-in isn&apos;t set up yet. Ask an admin to add the Telegram API keys in Admin → API apps.</p>
      ) : !s?.available ? (
        <ol className={`mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink/80 ${code}`}>
          <li>Go to <b>my.telegram.org</b>, sign in, and open <b>API development tools</b>.</li>
          <li>Create an app (any name) and copy <b>api_id</b> and <b>api_hash</b>.</li>
          <li>Enter them in <a href="/admin" className="font-medium text-telegram underline">Admin → API apps</a> and press <b>Test connection</b>.</li>
          <li>Come back here and sign in with a QR code or your phone number.</li>
        </ol>
      ) : !showForm ? (
        <button onClick={() => { setAdding(true); setError(null); }} className="mt-3 w-full rounded-lg border border-dashed border-telegram/50 py-2 text-sm font-semibold text-telegram hover:bg-telegram/5">
          + Add another Telegram account
        </button>
      ) : (
        <div className="mt-3">
          {accounts.length > 0 && !active && (
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">Add another account</span>
              <button onClick={() => { setAdding(false); setError(null); }} className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-paper">Cancel</button>
            </div>
          )}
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
            Each session is stored encrypted on this server only. You can end it any time here or in Telegram under Settings → Devices.
            {accounts.length > 0 && " To add a different account, scan with (or enter the phone number of) that account. Signing in to an account that's already here just renews it."}
          </p>
        </div>
      )}
    </section>
  );
}

/* ---------------- Facebook Messenger (Pages) ---------------- */

/** "3 min ago" style time. */
function ago(at?: number) {
  if (!at) return "";
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
}

/** A value to paste into the Meta app, with a copy button. */
function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  return (
    <div className="mt-1.5">
      <div className="text-[11px] font-medium text-muted">{label}</div>
      <div className="mt-0.5 flex items-center gap-1.5">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-paper px-2.5 py-1.5 text-[12px] text-ink">{shown ? value : "•".repeat(Math.min(24, value.length))}</code>
        {secret && (
          <button onClick={() => setShown((v) => !v)} className="shrink-0 rounded-lg px-2 py-1.5 text-[11px] text-muted hover:bg-paper">{shown ? "Hide" : "Show"}</button>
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
          {copied ? "Copied" : "Copy"}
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
  return (
    <a href="/api/messenger/connect" className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#1877f2] py-2 text-sm font-semibold text-white hover:bg-[#166fe0]">
      <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden><path d="M24 12a12 12 0 1 0-13.9 11.9v-8.4h-3V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12Z" /></svg>
      {again ? "Add or update Pages" : "Continue with Facebook"}
    </a>
  );
}

/** As with Telegram: everyone connects their own Pages; the owner or an admin manages each. The setup checklist is for admins. */
export function FacebookCard({
  s,
  isAdmin,
  userId,
  flash,
  webhook,
  onChanged,
}: {
  s?: AppStatus["messenger"];
  isAdmin: boolean;
  userId: string;
  flash?: string | null;
  webhook: string;
  onChanged: () => void;
}) {
  const ok = flash?.startsWith("ok:");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);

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

  /** Asks Facebook whether the Page still works and gets its messages; subscribes it again if not. */
  async function check(id: string) {
    setChecking(id);
    setError(null);
    try {
      const r = await fetch(`/api/messenger/pages/${encodeURIComponent(id)}`, { method: "POST" });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? `Couldn't check the Page (${r.status}). Try again.`);
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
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
          <h3 className="font-semibold">Facebook Messenger</h3>
          <div className="truncate text-xs text-muted">{s?.connected ? s.account : "Messages to your Facebook Pages"}</div>
        </div>
        <Badge ok={Boolean(s?.connected)} text={s?.connected ? (pagesOk ? "Connected" : "Needs attention") : "Not connected"} />
      </div>

      {flash && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
          {ok ? flash.slice(3) : flash}
        </p>
      )}
      {s?.error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{s.error}</p>}
      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

      {pages.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {pages.map((p) => {
            const problem = p.tokenError ?? (p.subscribed === false ? `Not getting new messages${p.subscribeError ? `: ${p.subscribeError}` : ""}. Press Check & fix.` : undefined);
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
                  <div className={`text-xs ${problem ? "text-rose-600" : "text-muted"}`}>
                    {problem ?? (p.subscribed ? `Receiving messages${p.checkedAt ? ` · checked ${ago(p.checkedAt)}` : ""}` : "Not checked yet")}
                  </div>
                  <ConnectedBy name={p.connectedByName} at={p.connectedAt} mine={p.connectedBy === userId} />
                </div>
                {(isAdmin || p.connectedBy === userId) && (
                  <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                    {p.tokenError ? (
                      <a href="/api/messenger/connect" className="text-xs font-medium text-messenger hover:underline">Reconnect</a>
                    ) : (
                      <button onClick={() => void check(p.id)} disabled={checking !== null} className="text-xs font-medium text-messenger hover:underline disabled:opacity-50">
                        {checking === p.id ? "Checking…" : "Check & fix"}
                      </button>
                    )}
                    <button onClick={() => void disconnect(p.id, p.name)} className="text-xs text-rose-600 hover:underline">Disconnect</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!isAdmin ? (
        s?.oauthAvailable ? (
          <ContinueWithFacebook again={pages.length > 0} />
        ) : (
          <p className="mt-3 text-sm text-muted">Facebook Login isn&apos;t set up yet. Ask an admin to add the Meta app keys in Admin → API apps.</p>
        )
      ) : (
        <>
          {s?.oauthAvailable && <ContinueWithFacebook again={pages.length > 0} />}

          <div className="mt-3 rounded-xl bg-paper/60 p-3">
            <button onClick={() => setShowSteps((v) => !v)} className="flex w-full items-center justify-between text-left text-sm font-semibold">
              <span>{allDone ? "Setup complete" : "Setup checklist"}</span>
              <span className="text-xs font-normal text-muted">{showSteps ? "Hide" : "Show"}</span>
            </button>
            {showSteps && (
              <ol className={`mt-3 space-y-3 ${code}`}>
                <Step n={1} done={Boolean(setup?.app)} title="Create a Meta app and save its keys">
                  At <b>developers.facebook.com</b> create an app (use case: <i>Engage with customers on Messenger</i>, type <i>Business</i>). Copy <b>App ID</b> and <b>App secret</b> (App settings → Basic) into{" "}
                  <a href="/admin" className="font-medium text-messenger underline">Admin → API apps</a>.
                </Step>
                <Step n={2} done={pages.length > 0} title="Allow the login redirect">
                  In the Meta app: <b>Facebook Login for Business → Settings → Valid OAuth Redirect URIs</b>, add:
                  <CopyField label="Redirect URI" value={callback} />
                </Step>
                <Step n={3} done={Boolean(setup?.verifiedAt)} title="Set up the webhook">
                  In the Meta app: <b>Messenger → Messenger API settings → Configure webhooks</b>. Paste both values, press <b>Verify and save</b>, then subscribe to <code>messages</code>, <code>message_echoes</code> and <code>messaging_postbacks</code>.
                  <CopyField label="Callback URL" value={webhook} />
                  {setup?.verifyToken ? <CopyField label="Verify token" value={setup.verifyToken} secret /> : <p className="mt-1.5 text-rose-600">No verify token: set AUTH_SECRET or MESSENGER_VERIFY_TOKEN on the server.</p>}
                  <p className={`mt-1.5 ${setup?.verifiedAt ? "text-emerald-700" : ""}`}>{setup?.verifiedAt ? `Meta verified this webhook ${ago(setup.verifiedAt)}.` : "Not verified by Meta yet."}</p>
                </Step>
                <Step n={4} done={pagesOk} title="Connect your Pages">
                  Press <b>Continue with Facebook</b> above and tick every Page to manage here. Each Page is subscribed to the webhook automatically.
                </Step>
                <Step n={5} done={Boolean(setup?.lastEventAt)} title="Receive a test message">
                  {setup?.lastEventAt ? <span className="text-emerald-700">Last message from Meta {ago(setup.lastEventAt)}.</span> : "Send a message to your Page from another Facebook account. It should appear in the inbox within seconds."}
                </Step>
              </ol>
            )}
            {showSteps && (
              <p className="mt-3 border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
                While the Meta app is in <b>Development</b> mode, only people with a role on the app (admins, developers, testers) can message your Pages through it. To get messages from everyone, switch the app to <b>Live</b> and request <b>Advanced access</b> for <code>pages_messaging</code> (App Review). Only Pages can be connected, not personal Messenger accounts, and replies must be sent within 24 hours of the person&apos;s last message.
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
