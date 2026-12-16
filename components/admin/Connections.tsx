"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon, MessengerIcon, TelegramIcon, paths } from "../icons";
import { LoadState, SectionHeader, StatusPill, btn, callJson, card, getList, input, ring } from "./shared";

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

const GROUPS: { id: Setting["group"]; title: string; desc: string; icon: React.ReactNode; test?: "telegram-account" | "telegram-bot" | "facebook"; required?: string[] }[] = [
  { id: "telegram-account", title: "Telegram account app", desc: "Lets you sign in with your own Telegram account (QR code / phone). Get the values at my.telegram.org → API development tools.", icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-telegram text-white"><TelegramIcon className="size-5" /></span>, test: "telegram-account", required: ["TELEGRAM_API_ID", "TELEGRAM_API_HASH"] },
  { id: "facebook", title: "Meta app (Facebook Messenger)", desc: "Powers “Continue with Facebook” for Pages and checks webhook signatures. From developers.facebook.com → your app → Settings → Basic.", icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-messenger text-white"><MessengerIcon className="size-5" /></span>, test: "facebook", required: ["MESSENGER_APP_ID", "MESSENGER_APP_SECRET"] },
  { id: "telegram-bot", title: "Telegram bot (optional)", desc: "A bot from @BotFather. Its chats appear marked “bot”.", icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-telegram/15 text-telegram"><TelegramIcon className="size-5" /></span>, test: "telegram-bot", required: ["TELEGRAM_BOT_TOKEN"] },
  { id: "app", title: "App", desc: "General settings.", icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink text-white"><Icon d={paths.settings} className="size-5" /></span> },
];

/** The API apps' settings (stored encrypted on the server). `onChanged` runs after a save or test, so the Overview's status follows. */
export function Connections({ onChanged }: { onChanged: () => void }) {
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

  return (
    <div>
      <SectionHeader
        title="Connections"
        desc={
          <>
            Values saved here are stored encrypted and take priority over <code className="rounded bg-paper px-1 ring-1 ring-line">.env.local</code>. Secrets are never shown again after saving; leave a secret field empty to keep its current value.
          </>
        }
      />
      <p className="mb-5 flex items-start gap-2 rounded-xl bg-white px-3.5 py-2.5 text-sm text-muted ring-1 ring-line">
        <Icon d={paths.key} className="mt-0.5 size-4 shrink-0" />
        <span>
          These are the app keys. Telegram accounts are signed in, and Facebook Pages connected, in{" "}
          <a href="/?settings=1" className={`rounded font-medium text-messenger underline-offset-2 hover:underline ${ring}`}>Settings</a>.
        </span>
      </p>
      {!settings ? (
        <LoadState error={loadError} onRetry={() => void load()} rows={6} />
      ) : (
        <div className="space-y-5">
          {GROUPS.map((g) => (
            <GroupCard
              key={g.id}
              group={g}
              settings={settings.filter((s) => s.group === g.id)}
              onSaved={(s) => {
                setSettings(s);
                onChanged();
              }}
              onTested={onChanged}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function GroupCard({ group, settings, onSaved, onTested }: { group: (typeof GROUPS)[number]; settings: Setting[]; onSaved: (s: Setting[]) => void; onTested: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);

  const dirty = Object.keys(draft).length > 0;
  const configured = (group.required ?? []).every((k) => settings.find((s) => s.key === k)?.hasValue);
  const headingId = `admin-group-${group.id}`;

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
      onTested();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby={headingId} className={`${card} @container overflow-hidden`}>
      <div className="flex flex-wrap items-start gap-3 p-4 sm:flex-nowrap sm:p-5">
        {group.icon}
        <div className="min-w-0 flex-1 basis-48">
          <h3 id={headingId} className="font-semibold">{group.title}</h3>
          <p className="mt-0.5 text-sm text-muted">{group.desc}</p>
        </div>
        {group.test && <StatusPill tone={configured ? "ok" : "off"} label={configured ? "Configured" : "Not set"} />}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <div className="grid gap-x-4 gap-y-5 border-t border-line px-4 py-5 sm:px-5 @xl:grid-cols-2">
          {settings.map((s) => {
            const id = `admin-setting-${s.key}`;
            const helpId = `${id}-help`;
            return (
              <div key={s.key} className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <label htmlFor={id} className="text-sm font-medium">{s.label}</label>
                  <SourceTag s={s} disabled={!!busy} onClear={() => void send({ [s.key]: null })} />
                </div>
                {s.options ? (
                  <select id={id} aria-describedby={helpId} className={input} value={draft[s.key] ?? s.value ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}>
                    {!s.value && <option value="">Default</option>}
                    {s.options.map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : (
                  <input
                    id={id}
                    aria-describedby={helpId}
                    aria-invalid={errors[s.key] ? true : undefined}
                    className={`${input} ${errors[s.key] ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/10" : ""}`}
                    type={s.secret ? "password" : "text"}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={s.secret ? (s.hasValue ? `${s.value} (saved, type to replace)` : "Not set") : s.placeholder ?? ""}
                    value={draft[s.key] ?? (s.secret ? "" : s.value)}
                    onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}
                  />
                )}
                <p id={helpId} className={`mt-1.5 text-xs break-words ${errors[s.key] ? "font-medium text-rose-600" : "text-muted"}`}>{errors[s.key] ?? s.help}</p>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 border-t border-line bg-paper/60 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
          <div className="min-w-0 flex-1" aria-live="polite">
            {msg ? (
              <p className={`flex items-start gap-1.5 text-sm break-words ${msg.ok ? "text-emerald-700" : "text-rose-600"}`}>
                <Icon d={msg.ok ? paths.check : paths.alert} className="mt-0.5 size-4 shrink-0" />
                {msg.text}
              </p>
            ) : dirty ? (
              <p className="text-sm text-muted">Unsaved changes</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {dirty && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => {
                  setDraft({});
                  setErrors({});
                }}
                className={btn.ghost}
              >
                Discard
              </button>
            )}
            {group.test && (
              <button type="button" onClick={() => void test()} disabled={!!busy} className={btn.secondary}>
                {busy === "test" ? "Testing…" : dirty ? "Save & test" : "Test connection"}
              </button>
            )}
            <button type="submit" disabled={!dirty || !!busy} className={btn.primary}>
              {busy === "save" ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

function SourceTag({ s, disabled, onClear }: { s: Setting; disabled: boolean; onClear: () => void }) {
  if (s.source === "env") return <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line" title="Value comes from .env.local">.env</span>;
  if (s.source === "admin")
    return (
      // The chip looks small, but on phones the button around it is 44px tall (the label row grows to fit,
      // so it never overlaps the field below).
      <button
        type="button"
        onClick={onClear}
        disabled={disabled}
        title="Remove the saved value and use .env.local again"
        aria-label={`${s.label}: saved here. Reset to use .env.local again`}
        className={`group -mx-1.5 inline-flex min-h-11 items-center rounded-lg px-1.5 disabled:opacity-50 sm:min-h-0 ${ring}`}
      >
        <span className="rounded-md bg-messenger/10 px-1.5 py-0.5 text-[11px] font-medium text-messenger transition group-hover:bg-rose-50 group-hover:text-rose-600">saved · reset</span>
      </button>
    );
  return null;
}
