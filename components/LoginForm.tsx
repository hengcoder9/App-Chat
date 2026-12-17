"use client";

import { useState } from "react";
import { Logo } from "./Logo";
import { useT } from "./LanguageProvider";
import { LanguageSwitch } from "./LanguageSwitch";
import { auth } from "@/lib/i18n/auth";
import { common } from "@/lib/i18n/common";

export default function LoginForm({ mode, needsCode }: { mode: "login" | "setup"; needsCode: boolean }) {
  const t = useT();
  const setup = mode === "setup";
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "", setupCode: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (setup && form.password !== form.confirm) return setError(t(auth.passwordsDontMatch));
    setBusy(true);
    let r: Response;
    try {
      r = await fetch(setup ? "/api/auth/setup" : "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
    } catch {
      setBusy(false);
      return setError(t(common.cantReachServer));
    }
    if (r.ok) {
      window.location.href = "/";
      return;
    }
    setBusy(false);
    setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? t(common.somethingWentWrong));
  }

  const input = "w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[15px] outline-none transition focus:border-messenger focus:ring-4 focus:ring-messenger/10";

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <Logo className="size-16 drop-shadow-lg" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight">{t(setup ? auth.setupTitle : auth.signInTitle)}</h1>
          <p className="mt-1 text-sm text-muted">
            {t(setup ? auth.setupSubtitle : auth.signInSubtitle)}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-sm">
          {setup && (
            <Field label={t(auth.name)}>
              <input className={input} value={form.name} onChange={set("name")} autoComplete="name" placeholder={t(auth.namePlaceholder)} />
            </Field>
          )}
          <Field label={t(auth.email)}>
            <input className={input} type="email" required value={form.email} onChange={set("email")} autoComplete="email" autoFocus placeholder={t(auth.emailPlaceholder)} />
          </Field>
          <Field label={t(auth.password)}>
            <input className={input} type="password" required value={form.password} onChange={set("password")} autoComplete={setup ? "new-password" : "current-password"} minLength={setup ? 8 : undefined} />
          </Field>
          {setup && (
            <Field label={t(auth.confirmPassword)}>
              <input className={input} type="password" required value={form.confirm} onChange={set("confirm")} autoComplete="new-password" />
            </Field>
          )}
          {setup && needsCode && (
            <Field label={t(auth.setupCode)} hint={t(auth.setupCodeHint)}>
              <input className={input} required value={form.setupCode} onChange={set("setupCode")} autoComplete="off" />
            </Field>
          )}

          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{error}</p>}

          <button disabled={busy} className="w-full rounded-xl bg-ink py-2.5 text-[15px] font-semibold text-on-ink transition hover:bg-ink/90 disabled:opacity-60">
            {t(busy ? common.pleaseWait : setup ? auth.createAccount : auth.signIn)}
          </button>
        </form>

        <div className="mt-5 flex justify-center">
          <LanguageSwitch />
        </div>
      </div>
    </main>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}
