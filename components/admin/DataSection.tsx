"use client";

import { useState } from "react";
import { Icon, paths } from "../icons";
import { ErrorLine, Notice, SectionHeader, Skeleton, btn, callJson, card, mb, num, type DataInfo, type Resource } from "./shared";

/** What's stored, and actions that clear it. Each one asks for a second click before it runs. The summary is shared with the Overview. */
export function DataSection({ data }: { data: Resource<DataInfo> }) {
  const info = data.data;
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(action: string) {
    setConfirm(null);
    setBusy(action);
    setMsg(null);
    try {
      const { ok, j } = await callJson("/api/admin/data", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      setMsg({ ok, text: String(j.message ?? j.error ?? (ok ? "Done." : "That didn't work.")) });
      await data.reload();
    } finally {
      setBusy(null);
    }
  }

  const actions: { id: string; icon: string; title: string; what: React.ReactNode; button: string; danger: boolean; confirmText: string }[] = [
    {
      id: "chats",
      icon: paths.inbox,
      title: "Chats and messages",
      what: <>{info ? <><b className="text-ink">{num(info.chats)}</b> chats, <b className="text-ink">{num(info.messages)}</b> messages stored.</> : "…"} Telegram fetches your recent chats again within a minute (older history loads when you open a chat). Messenger brings back each Page&rsquo;s 25 most recent conversations; older Messenger and bot history is gone.</>,
      button: "Clear chats and messages",
      danger: true,
      confirmText: "Delete every stored chat and message? This can't be undone.",
    },
    {
      id: "media",
      icon: paths.file,
      title: "Stored photos and files",
      what: <>{info ? <><b className="text-ink">{num(info.files.files)}</b> files, <b className="text-ink">{mb(info.files.bytes)}</b>.</> : "…"} Chat photos and Telegram photos, videos and voice notes download again when they&rsquo;re shown. Files you sent from here can&rsquo;t be opened any more.</>,
      button: "Clear stored files",
      danger: true,
      confirmText: "Delete every stored photo and file? Files you sent can't be recovered.",
    },
    {
      id: info?.statsSince ? "stats-all" : "stats",
      icon: paths.chart,
      title: "Dashboard numbers",
      what: info?.statsSince ? <>Counting from <b className="text-ink">{new Date(info.statsSince).toLocaleString()}</b>. Messages before that are kept but not counted.</> : <>Start the dashboard&rsquo;s numbers fresh from now. Nothing is deleted: older messages just stop counting.</>,
      button: info?.statsSince ? "Count all messages again" : "Reset dashboard numbers",
      danger: false,
      confirmText: info?.statsSince ? "Count all stored messages on the dashboard again?" : "Start counting the dashboard from now?",
    },
  ];

  const tiles: [string, string | undefined, string?][] = [
    ["Chats", info && num(info.chats)],
    ["Messages", info && num(info.messages)],
    ["Stored files", info && num(info.files.files), info && mb(info.files.bytes)],
  ];

  return (
    <div>
      <SectionHeader title="Data" desc="Your account, other users, connected Telegram and Facebook logins and API keys are never removed here." />

      <div className="space-y-4">
        <dl className="grid grid-cols-3 gap-2 sm:gap-3" aria-busy={data.loading || undefined}>
          {tiles.map(([label, value, sub]) => (
            <div key={label} className={`${card} min-w-0 px-3 py-3 sm:px-4`}>
              <dt className="truncate text-xs text-muted">{label}</dt>
              <dd className="mt-0.5 truncate text-lg font-bold tracking-tight tabular-nums sm:text-2xl">{value ?? (data.loading ? <Skeleton className="mt-1 h-6 w-16" /> : <span className="text-muted" aria-label="Not loaded">—</span>)}</dd>
              {sub && <dd className="truncate text-xs text-muted">{sub}</dd>}
            </div>
          ))}
        </dl>

        {data.error && <ErrorLine error={info ? `Couldn't refresh: ${data.error}` : data.error} onRetry={() => void data.reload()} />}
        {msg && (
          <Notice ok={msg.ok} onClose={() => setMsg(null)}>
            {msg.text}
          </Notice>
        )}

        {actions.map((a) => (
          <section key={a.id} className={`${card} p-4 sm:p-5`} aria-labelledby={`admin-data-${a.id}`}>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${a.danger ? "bg-rose-50 text-rose-600" : "bg-paper text-ink ring-1 ring-line"}`}>
                <Icon d={a.icon} className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id={`admin-data-${a.id}`} className="font-semibold">{a.title}</h3>
                <p className="mt-1 text-sm text-muted">{a.what}</p>
              </div>
              {confirm !== a.id && (
                <button type="button" disabled={!info || !!busy} onClick={() => setConfirm(a.id)} className={`${a.danger ? btn.danger : btn.secondary} shrink-0`}>
                  {a.danger && <Icon d={paths.trash} className="size-4" />}
                  {busy === a.id ? "Working…" : a.button}
                </button>
              )}
            </div>
            {confirm === a.id && (
              <div role="group" aria-label={`Confirm: ${a.title}`} className={`mt-4 flex flex-col gap-3 rounded-xl px-4 py-3 text-sm sm:flex-row sm:items-center ${a.danger ? "bg-rose-50 text-rose-800 ring-1 ring-rose-200" : "bg-paper ring-1 ring-line"}`}>
                <span className="flex flex-1 items-start gap-2">
                  {a.danger && <Icon d={paths.alert} className="mt-0.5 size-4 shrink-0" />}
                  {a.confirmText}
                </span>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setConfirm(null)} className={btn.ghost} autoFocus>Cancel</button>
                  <button type="button" onClick={() => void run(a.id)} className={a.danger ? btn.dangerSolid : btn.primary}>Yes, {a.danger ? "delete" : "do it"}</button>
                </div>
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
