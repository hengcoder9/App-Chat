"use client";

import { useState } from "react";
import { Icon, paths } from "../icons";
import { useLang, useT } from "../LanguageProvider";
import { admin as A } from "@/lib/i18n/admin";
import { common } from "@/lib/i18n/common";
import { formatDate } from "@/lib/i18n";
import { ErrorLine, Notice, SectionHeader, Skeleton, btn, callJson, card, mb, useNum, type DataInfo, type Resource } from "./shared";

/** What's stored, and actions that clear it. Each one asks for a second click before it runs. The summary is shared with the Overview. */
export function DataSection({ data }: { data: Resource<DataInfo> }) {
  const t = useT();
  const { lang } = useLang();
  const num = useNum();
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
      setMsg({ ok, text: String(j.message ?? j.error ?? (ok ? t(A.doneDot) : t(A.didntWork))) });
      await data.reload();
    } finally {
      setBusy(null);
    }
  }

  const actions: { id: string; icon: string; title: string; what: React.ReactNode; button: string; danger: boolean; confirmText: string }[] = [
    {
      id: "chats",
      icon: paths.inbox,
      title: t(A.chatsAndMessages),
      what: <>{info ? <>{t(A.storedChatsBefore)}<b className="text-ink">{num(info.chats)}</b>{t(A.storedChatsMiddle)}<b className="text-ink">{num(info.messages)}</b>{t(A.storedChatsAfter)}</> : "…"} {t(A.chatsWhat)}</>,
      button: t(A.clearChats),
      danger: true,
      confirmText: t(A.confirmClearChats),
    },
    {
      id: "media",
      icon: paths.file,
      title: t(A.storedPhotosFiles),
      what: <>{info ? <>{t(A.storedFilesBefore)}<b className="text-ink">{num(info.files.files)}</b>{t(A.storedFilesMiddle)}<b className="text-ink">{mb(info.files.bytes)}</b>{t(A.storedFilesAfter)}</> : "…"} {t(A.mediaWhat)}</>,
      button: t(A.clearFiles),
      danger: true,
      confirmText: t(A.confirmClearFiles),
    },
    {
      id: info?.statsSince ? "stats-all" : "stats",
      icon: paths.chart,
      title: t(A.dashboardNumbers),
      what: info?.statsSince ? <>{t(A.countingFromBefore)}<b className="text-ink">{formatDate(lang, info.statsSince, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })}</b>{t(A.countingFromAfter)}</> : <>{t(A.statsFresh)}</>,
      button: info?.statsSince ? t(A.countAllAgain) : t(A.resetDashboard),
      danger: false,
      confirmText: info?.statsSince ? t(A.confirmCountAll) : t(A.confirmStartNow),
    },
  ];

  const tiles: [string, string | undefined, string?][] = [
    [t(A.chats), info && num(info.chats)],
    [t(A.messages), info && num(info.messages)],
    [t(A.storedFiles), info && num(info.files.files), info && mb(info.files.bytes)],
  ];

  return (
    <div>
      <SectionHeader title={t(A.navData)} desc={t(A.dataDesc)} />

      <div className="space-y-4">
        <dl className="grid grid-cols-3 gap-2 sm:gap-3" aria-busy={data.loading || undefined}>
          {tiles.map(([label, value, sub]) => (
            <div key={label} className={`${card} min-w-0 px-3 py-3 sm:px-4`}>
              <dt className="truncate text-xs text-muted">{label}</dt>
              <dd className="mt-0.5 truncate text-lg font-bold tracking-tight tabular-nums sm:text-2xl">{value ?? (data.loading ? <Skeleton className="mt-1 h-6 w-16" /> : <span className="text-muted" aria-label={t(A.notLoaded)}>—</span>)}</dd>
              {sub && <dd className="truncate text-xs text-muted">{sub}</dd>}
            </div>
          ))}
        </dl>

        {data.error && <ErrorLine error={info ? t(A.couldntRefreshX, { error: data.error }) : data.error} onRetry={() => void data.reload()} />}
        {msg && (
          <Notice ok={msg.ok} onClose={() => setMsg(null)}>
            {msg.text}
          </Notice>
        )}

        {actions.map((a) => (
          <section key={a.id} className={`${card} p-4 sm:p-5`} aria-labelledby={`admin-data-${a.id}`}>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${a.danger ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400" : "bg-paper text-ink ring-1 ring-line"}`}>
                <Icon d={a.icon} className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id={`admin-data-${a.id}`} className="font-semibold">{a.title}</h3>
                <p className="mt-1 text-sm text-muted">{a.what}</p>
              </div>
              {confirm !== a.id && (
                <button type="button" disabled={!info || !!busy} onClick={() => setConfirm(a.id)} className={`${a.danger ? btn.danger : btn.secondary} shrink-0`}>
                  {a.danger && <Icon d={paths.trash} className="size-4" />}
                  {busy === a.id ? t(A.working) : a.button}
                </button>
              )}
            </div>
            {confirm === a.id && (
              <div role="group" aria-label={t(A.confirmX, { title: a.title })} className={`mt-4 flex flex-col gap-3 rounded-xl px-4 py-3 text-sm sm:flex-row sm:items-center ${a.danger ? "bg-rose-50 text-rose-800 ring-1 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-500/30" : "bg-paper ring-1 ring-line"}`}>
                <span className="flex flex-1 items-start gap-2">
                  {a.danger && <Icon d={paths.alert} className="mt-0.5 size-4 shrink-0" />}
                  {a.confirmText}
                </span>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setConfirm(null)} className={btn.ghost} autoFocus>{t(common.cancel)}</button>
                  <button type="button" onClick={() => void run(a.id)} className={a.danger ? btn.dangerSolid : btn.primary}>{a.danger ? t(A.yesDelete) : t(A.yesDoIt)}</button>
                </div>
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
