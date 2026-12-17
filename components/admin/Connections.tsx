"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon, MessengerIcon, TelegramIcon, paths } from "../icons";
import { useT } from "../LanguageProvider";
import { admin as A, adminSettings } from "@/lib/i18n/admin";
import { common } from "@/lib/i18n/common";
import type { Entry } from "@/lib/i18n";
import { BillingSetupNote } from "./Billing";
import { LoadState, SectionHeader, StatusPill, btn, callJson, card, getList, input, ring, type StatusInfo } from "./shared";

interface Setting {
  key: string;
  group: "telegram-account" | "telegram-bot" | "facebook" | "app" | "billing";
  label: string;
  help: string;
  secret: boolean;
  options?: string[];
  placeholder?: string;
  source: "admin" | "env" | "unset";
  hasValue: boolean;
  value: string;
}

const GROUPS: { id: Setting["group"]; title: Entry; desc: Entry; icon: React.ReactNode; test?: "telegram-account" | "telegram-bot" | "facebook"; required?: string[] }[] = [
  { id: "telegram-account", title: A.grpTgAccountTitle, desc: A.grpTgAccountDesc, icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-telegram text-white"><TelegramIcon className="size-5" /></span>, test: "telegram-account", required: ["TELEGRAM_API_ID", "TELEGRAM_API_HASH"] },
  { id: "facebook", title: A.grpFacebookTitle, desc: A.grpFacebookDesc, icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-messenger text-white"><MessengerIcon className="size-5" /></span>, test: "facebook", required: ["MESSENGER_APP_ID", "MESSENGER_APP_SECRET"] },
  { id: "telegram-bot", title: A.grpTgBotTitle, desc: A.grpTgBotDesc, icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-telegram/15 text-telegram"><TelegramIcon className="size-5" /></span>, test: "telegram-bot", required: ["TELEGRAM_BOT_TOKEN"] },
  { id: "app", title: A.grpAppTitle, desc: A.grpAppDesc, icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink text-on-ink"><Icon d={paths.settings} className="size-5" /></span> },
];

/** AnajakPay's keys: shown in Admin → Billing rather than here. */
const BILLING_GROUP: (typeof GROUPS)[number] = {
  id: "billing",
  title: A.grpBillingTitle,
  desc: A.grpBillingDesc,
  icon: <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white"><Icon d={paths.card} className="size-5" /></span>,
  required: ["ANAJAKPAY_PROFILE_ID", "ANAJAKPAY_SECRET"],
};

/** Admin → Billing: enter or change the AnajakPay keys (stored encrypted like the other app keys). */
export function BillingKeys({ onSaved }: { onSaved: () => void }) {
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
  if (!settings) return <LoadState error={loadError} onRetry={() => void load()} rows={2} />;
  return (
    <GroupCard
      group={BILLING_GROUP}
      settings={settings.filter((s) => s.group === "billing")}
      onSaved={(s) => {
        setSettings(s);
        onSaved();
      }}
      onTested={onSaved}
    />
  );
}

/** The API apps' settings (stored encrypted on the server). `onChanged` runs after a save or test, so the Overview's status follows. */
export function Connections({ onChanged, billing }: { onChanged: () => void; billing?: StatusInfo["billing"] }) {
  const t = useT();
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
        title={t(A.navConnections)}
        desc={
          <>
            {t(A.connDescBefore)} <code className="rounded bg-paper px-1 ring-1 ring-line">.env.local</code>
            {t(A.connDescAfter)}
          </>
        }
      />
      <p className="mb-5 flex items-start gap-2 rounded-xl bg-surface px-3.5 py-2.5 text-sm text-muted ring-1 ring-line">
        <Icon d={paths.key} className="mt-0.5 size-4 shrink-0" />
        <span>
          {t(A.appKeysNote)}{" "}
          <a href="/?settings=1" className={`rounded font-medium text-messenger underline-offset-2 hover:underline ${ring}`}>{t(common.settings)}</a>
          {t(A.fullStop)}
        </span>
      </p>
      {!settings ? (
        <LoadState error={loadError} onRetry={() => void load()} rows={6} />
      ) : (
        <div className="space-y-5">
          {/* Member payments use server env vars (not saved here): say what's missing and the webhook URL. */}
          {billing && <BillingSetupNote setup={billing} />}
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
  const t = useT();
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
        setMsg({ ok: false, text: j.error ?? t(A.someInvalid) });
        return false;
      }
      setErrors({});
      setDraft({});
      onSaved(j as unknown as Setting[]);
      setMsg({ ok: true, text: t(A.savedApplyNow) });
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
      setMsg({ ok: j.ok === true, text: String(j.message ?? j.error ?? t(A.noTestAnswer)) });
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
          <h3 id={headingId} className="font-semibold">{t(group.title)}</h3>
          <p className="mt-0.5 text-sm text-muted">{t(group.desc)}</p>
        </div>
        {(group.test || group.required) && <StatusPill tone={configured ? "ok" : "off"} label={configured ? t(A.configured) : t(A.notSet)} />}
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
            const text = adminSettings[s.key];
            const label = text ? t(text.label) : s.label;
            return (
              <div key={s.key} className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <label htmlFor={id} className="text-sm font-medium">{label}</label>
                  <SourceTag s={s} label={label} disabled={!!busy} onClear={() => void send({ [s.key]: null })} />
                </div>
                {s.options ? (
                  <select id={id} aria-describedby={helpId} className={input} value={draft[s.key] ?? s.value ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}>
                    {!s.value && <option value="">{t(A.defaultOption)}</option>}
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
                    placeholder={s.secret ? (s.hasValue ? t(A.savedTypeToReplace, { value: s.value }) : t(A.notSet)) : s.placeholder ?? ""}
                    value={draft[s.key] ?? (s.secret ? "" : s.value)}
                    onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}
                  />
                )}
                <p id={helpId} className={`mt-1.5 text-xs break-words ${errors[s.key] ? "font-medium text-rose-600 dark:text-rose-400" : "text-muted"}`}>{errors[s.key] ?? (text ? t(text.help) : s.help)}</p>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 border-t border-line bg-paper/60 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
          <div className="min-w-0 flex-1" aria-live="polite">
            {msg ? (
              <p className={`flex items-start gap-1.5 text-sm break-words ${msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                <Icon d={msg.ok ? paths.check : paths.alert} className="mt-0.5 size-4 shrink-0" />
                {msg.text}
              </p>
            ) : dirty ? (
              <p className="text-sm text-muted">{t(A.unsavedChanges)}</p>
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
                {t(A.discard)}
              </button>
            )}
            {group.test && (
              <button type="button" onClick={() => void test()} disabled={!!busy} className={btn.secondary}>
                {busy === "test" ? t(A.testing) : dirty ? t(A.saveAndTest) : t(A.testConnection)}
              </button>
            )}
            <button type="submit" disabled={!dirty || !!busy} className={btn.primary}>
              {busy === "save" ? t(common.saving) : t(common.save)}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

function SourceTag({ s, label, disabled, onClear }: { s: Setting; label: string; disabled: boolean; onClear: () => void }) {
  const t = useT();
  if (s.source === "env") return <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line" title={t(A.fromEnvTitle)}>.env</span>;
  if (s.source === "admin")
    return (
      // The chip looks small, but on phones the button around it is 44px tall (the label row grows to fit,
      // so it never overlaps the field below).
      <button
        type="button"
        onClick={onClear}
        disabled={disabled}
        title={t(A.resetTitle)}
        aria-label={t(A.resetAria, { label })}
        className={`group -mx-1.5 inline-flex min-h-11 items-center rounded-lg px-1.5 disabled:opacity-50 sm:min-h-0 ${ring}`}
      >
        <span className="rounded-md bg-messenger/10 px-1.5 py-0.5 text-[11px] font-medium text-messenger transition group-hover:bg-rose-50 group-hover:text-rose-600 dark:group-hover:bg-rose-500/15 dark:group-hover:text-rose-400">{t(A.savedReset)}</span>
      </button>
    );
  return null;
}
