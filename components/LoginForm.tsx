"use client";

import { useState } from "react";
import { PlatformIcon } from "./icons";

export default function LoginForm({ mode, needsCode }: { mode: "login" | "setup"; needsCode: boolean }) {
  const setup = mode === "setup";
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "", setupCode: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (setup && form.password !== form.confirm) return setError("Passwords don't match.");
    setBusy(true);
    const r = await fetch(setup ? "/api/auth/setup" : "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form),
    });
    if (r.ok) {
      window.location.href = "/";
      return;
    }
    setBusy(false);
    setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Something went wrong.");
  }

  const input = "w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-[15px] outline-none transition focus:border-messenger focus:ring-4 focus:ring-messenger/10";

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex -space-x-2">
            <span className="grid size-12 place-items-center rounded-2xl bg-messenger text-white shadow-lg ring-4 ring-paper"><PlatformIcon platform="messenger" className="size-6" /></span>
            <span className="grid size-12 place-items-center rounded-2xl bg-telegram text-white shadow-lg ring-4 ring-paper"><PlatformIcon platform="telegram" className="size-6" /></span>
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight">{setup ? "Create your account" : "Sign in to Chating"}</h1>
          <p className="mt-1 text-sm text-muted">
            {setup ? "This is the first run. The account you create here owns this inbox." : "Your Messenger and Telegram chats in one place."}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-line bg-white p-5 shadow-sm">
          {setup && (
            <Field label="Name">
              <input className={input} value={form.name} onChange={set("name")} autoComplete="name" placeholder="Your name" />
            </Field>
          )}
          <Field label="Email">
            <input className={input} type="email" required value={form.email} onChange={set("email")} autoComplete="email" autoFocus placeholder="you@example.com" />
          </Field>
          <Field label="Password">
            <input className={input} type="password" required value={form.password} onChange={set("password")} autoComplete={setup ? "new-password" : "current-password"} minLength={setup ? 8 : undefined} />
          </Field>
          {setup && (
            <Field label="Confirm password">
              <input className={input} type="password" required value={form.confirm} onChange={set("confirm")} autoComplete="new-password" />
            </Field>
          )}
          {setup && needsCode && (
            <Field label="Setup code" hint="The SETUP_CODE value from the server's .env.local">
              <input className={input} required value={form.setupCode} onChange={set("setupCode")} autoComplete="off" />
            </Field>
          )}

          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

          <button disabled={busy} className="w-full rounded-xl bg-ink py-2.5 text-[15px] font-semibold text-white transition hover:bg-ink/90 disabled:opacity-60">
            {busy ? "Please wait…" : setup ? "Create account" : "Sign in"}
          </button>
        </form>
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
