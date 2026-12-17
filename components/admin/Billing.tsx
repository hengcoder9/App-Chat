"use client";

import { useState } from "react";
import type { PaymentStatus, PlanId } from "@/lib/types";
import { Icon, paths } from "../icons";
import { useLang, useT } from "../LanguageProvider";
import { admin as A } from "@/lib/i18n/admin";
import { common } from "@/lib/i18n/common";
import { formatDate, formatNumber, type Entry, type Lang, type Vars } from "@/lib/i18n";
import { BillingKeys } from "./Connections";
import { LoadState, Notice, SectionHeader, StatusPill, btn, callJson, card, getObject, ring, useResource, type BillingSetup, type Tone } from "./shared";

/** One payment as GET /api/admin/billing lists it. */
interface AdminPayment {
  id: string;
  userId: string;
  userName: string;
  plan: PlanId;
  planLabel: string;
  amountUsd: number;
  status: PaymentStatus;
  createdAt: number;
  paidAt?: number;
  appliedAt?: number;
  grantedUntil?: number;
  grantedLifetime?: boolean;
  source?: "callback" | "poll";
  paidAmount?: string;
  currency?: string;
  externalRef?: string;
  error?: string;
  /** Went through, but an admin should look (paid while already lifetime, callback disagreeing…). */
  review?: string;
}

interface BillingData {
  setup: BillingSetup;
  payments: AdminPayment[];
}

const STATUS: Record<PaymentStatus, { tone: Tone; label: Entry }> = {
  paid: { tone: "ok", label: A.payPaid },
  pending: { tone: "warn", label: A.payPending },
  underpaid: { tone: "bad", label: A.payUnderpaid },
  expired: { tone: "off", label: A.payExpired },
  failed: { tone: "bad", label: A.payFailed },
};

const when = (ts: number, lang: Lang) => formatDate(lang, ts, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }, "en-GB");
const usd = (n: number, lang: Lang) => `$${formatNumber(lang, n, { minimumFractionDigits: 0, maximumFractionDigits: 2 }, "en-US")}`;
type T = (e: Entry, vars?: Vars) => string;
const nPayments = (t: T, n: number) => t(n === 1 ? A.paymentsOne : A.paymentsMany, { count: n });

/** Admin → Billing: whether payments work, and every payment members made. */
export function Billing() {
  const t = useT();
  const { lang } = useLang();
  const res = useResource(() => getObject<BillingData>("/api/admin/billing"));
  const d = res.data;
  const paid = d?.payments.filter((p) => p.status === "paid") ?? [];
  const since = Date.now() - 30 * 86_400_000;
  const last30 = paid.filter((p) => (p.paidAt ?? p.createdAt) >= since);

  return (
    <div>
      <SectionHeader
        title={t(A.navBilling)}
        desc={t(A.billingDesc)}
        actions={
          <button type="button" className={btn.secondary} disabled={res.loading} onClick={() => void res.reload()}>
            <Icon d={paths.refresh} className={`size-4 ${res.loading ? "animate-spin" : ""}`} />
            {res.loading ? t(common.loading) : t(common.refresh)}
          </button>
        }
      />
      {!d ? (
        <LoadState error={res.error} onRetry={() => void res.reload()} rows={5} />
      ) : (
        <div className="space-y-5">
          <BillingSetupNote setup={d.setup} />
          <BillingKeys onSaved={() => void res.reload()} />

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[
              [t(A.paidLast30), usd(last30.reduce((n, p) => n + p.amountUsd, 0), lang), nPayments(t, last30.length)],
              [t(A.paidAllListed), usd(paid.reduce((n, p) => n + p.amountUsd, 0), lang), nPayments(t, paid.length)],
              [t(A.needALook), String(d.payments.filter((p) => p.status === "underpaid" || p.review || (p.status === "paid" && !p.appliedAt)).length), t(A.needALookSub)],
            ].map(([label, value, sub], i) => (
              <div key={label} className={`${card} min-w-0 px-4 py-3 ${i === 2 ? "col-span-2 sm:col-span-1" : ""}`}>
                <dt className="truncate text-xs text-muted">{label}</dt>
                <dd className="truncate text-2xl font-bold tracking-tight tabular-nums">{value}</dd>
                <dd className="truncate text-xs text-muted">{sub}</dd>
              </div>
            ))}
          </dl>

          <Payments list={d.payments} loading={res.loading} onChanged={() => void res.reload()} />
          {res.error && <Notice ok={false}>{t(A.couldntRefreshX, { error: res.error })}</Notice>}
        </div>
      )}
    </div>
  );
}

function Payments({ list, loading, onChanged }: { list: AdminPayment[]; loading: boolean; onChanged: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const [checking, setChecking] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** Asks AnajakPay about one payment now (e.g. a member says they paid but the app shows it waiting or expired). */
  async function check(p: AdminPayment) {
    setChecking(p.id);
    setMsg(null);
    try {
      const r = await callJson(`/api/admin/billing/${encodeURIComponent(p.id)}`, { method: "POST" });
      if (!r.ok) return setMsg({ ok: false, text: r.j.error ?? t(A.couldntCheckIt) });
      const status = r.j.status as PaymentStatus;
      setMsg({
        ok: status === "paid",
        text:
          status === "paid"
            ? t(r.j.applied ? A.checkPaidApplied : A.checkPaidLater, { name: p.userName })
            : status === "underpaid"
              ? t(A.checkUnderpaid, { name: p.userName })
              : t(A.checkNotPaid, { name: p.userName }),
      });
      onChanged();
    } finally {
      setChecking(null);
    }
  }
  return (
    <div className={`${card} @container overflow-hidden`}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <h3 className="text-sm font-semibold">
          {t(A.payments)} <span className="font-normal text-muted">· {t(A.latestN, { count: list.length })}</span>
        </h3>
        {loading && <span className="text-xs text-muted" role="status">{t(A.updating)}</span>}
      </div>
      {msg && (
        <div className="border-b border-line px-4 py-3 sm:px-5">
          <Notice ok={msg.ok} onClose={() => setMsg(null)}>
            {msg.text}
          </Notice>
        </div>
      )}
      {list.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted">{t(A.noPayments)}</p>
      ) : (
        <>
          <div className="hidden grid-cols-[9.5rem_minmax(0,1fr)_7rem_5rem_7rem] gap-3 border-b border-line bg-paper/60 px-5 py-2 text-xs font-medium tracking-wide text-muted uppercase @3xl:grid" aria-hidden>
            <span>{t(A.colTime)}</span>
            <span>{t(A.colMemberTxn)}</span>
            <span>{t(A.plan)}</span>
            <span className="text-right">{t(A.colAmount)}</span>
            <span className="text-right">{t(A.colStatus)}</span>
          </div>
          <ul className="divide-y divide-line">
            {list.map((p) => (
              <li key={p.id} className="grid gap-1 px-4 py-3 sm:px-5 @3xl:grid-cols-[9.5rem_minmax(0,1fr)_7rem_5rem_7rem] @3xl:items-center @3xl:gap-3">
                <span className="order-2 text-xs text-muted tabular-nums @3xl:order-none @3xl:text-sm">{when(p.createdAt, lang)}</span>
                <span className="order-1 flex min-w-0 items-center justify-between gap-2 @3xl:order-none @3xl:block">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{p.userName}</span>
                    <TxnId id={p.id} />
                  </span>
                  <span className="@3xl:hidden">
                    <StatusPill tone={STATUS[p.status].tone} label={t(STATUS[p.status].label)} />
                  </span>
                </span>
                <span className="order-3 text-sm @3xl:order-none">
                  <span className="@3xl:hidden">{usd(p.amountUsd, lang)} · </span>
                  {p.planLabel}
                </span>
                <span className="hidden text-right text-sm font-semibold tabular-nums @3xl:block">{usd(p.amountUsd, lang)}</span>
                <span className="hidden justify-end @3xl:flex">
                  <StatusPill tone={STATUS[p.status].tone} label={t(STATUS[p.status].label)} />
                </span>
                <Details p={p} />
                {(p.status === "pending" || p.status === "expired" || (p.status === "paid" && !p.appliedAt)) && Date.now() - p.createdAt < 86_400_000 && (
                  <span className="order-5 @3xl:col-span-5 @3xl:-mt-1">
                    <button type="button" className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition hover:bg-paper disabled:opacity-50 sm:min-h-8 ${ring}`} disabled={checking === p.id} onClick={() => void check(p)}>
                      <Icon d={paths.refresh} className={`size-3.5 ${checking === p.id ? "animate-spin" : ""}`} />
                      {checking === p.id ? t(A.checking) : t(A.checkWithAnajak)}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** One line under a payment: what was granted, the bank's reference, or what went wrong. */
function Details({ p }: { p: AdminPayment }) {
  const t = useT();
  const { lang } = useLang();
  const bits: string[] = [];
  if (p.status === "paid") {
    bits.push(p.appliedAt ? (p.grantedLifetime ? t(A.lifetimeGranted) : p.grantedUntil ? t(A.planUntil, { date: formatDate(lang, p.grantedUntil, { day: "numeric", month: "short", year: "numeric" }, "en-GB") }) : t(A.added)) : t(A.paidNotAdded));
    if (p.paidAt) bits.push(t(A.paidWhen, { when: when(p.paidAt, lang) }));
    if (p.source) bits.push(p.source === "callback" ? t(A.viaCallback) : t(A.viaStatusCheck));
  }
  if (p.paidAmount && p.status !== "paid") bits.push(t(A.paidAmount, { amount: `${p.paidAmount} ${p.currency ?? ""}`.trim() }));
  if (p.externalRef) bits.push(t(A.bankRef, { ref: p.externalRef }));
  if (p.error) bits.push(p.error);
  if (!bits.length && !p.review) return null;
  return (
    <p className={`order-4 text-xs break-words @3xl:col-span-5 @3xl:-mt-1 ${p.status === "underpaid" || p.status === "failed" ? "text-rose-700 dark:text-rose-300" : "text-muted"}`}>
      {bits.join(" · ")}
      {p.review && <b className={`block font-medium text-amber-800 dark:text-amber-300 ${bits.length ? "mt-0.5" : ""}`}>{t(A.needsALookReview, { review: p.review })}</b>}
    </p>
  );
}

function TxnId({ id }: { id: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={t(A.copyTxnId)}
      onClick={() =>
        void navigator.clipboard?.writeText(id).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
      className={`-mx-1 inline-flex min-h-11 max-w-full sm:min-h-8 items-center rounded px-1 font-mono text-[11px] text-muted hover:bg-paper hover:text-ink ${ring}`}
    >
      <span className="truncate">{copied ? t(common.copied) : id}</span>
    </button>
  );
}

/** What to set up for payments (also shown on the Overview and in Connections). */
export function BillingSetupNote({ setup, compact }: { setup: BillingSetup; compact?: boolean }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard?.writeText(setup.webhookUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  const ok = setup.configured;
  if (ok && compact) return null;
  return (
    <section className={`rounded-2xl border px-4 py-3.5 text-sm ${ok ? "border-line bg-surface" : "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"}`} aria-label={t(A.paymentsSetupAria)}>
      <div className="flex items-start gap-3">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"}`}>
          <Icon d={paths.card} className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{ok ? t(A.paymentsAreSetUp) : t(A.memberPaymentsNotSetUp)}</p>
          {!ok && (
            <p className="mt-0.5">
              {t(A.setupAdd)} {setup.missing.map((m, i) => (
                <span key={m}>
                  {i > 0 && (i === setup.missing.length - 1 ? t(A.listAnd) : t(A.listComma))}
                  <code className="rounded bg-white/70 px-1 text-[12px] ring-1 ring-amber-200 dark:bg-black/20 dark:ring-amber-500/30">{m}</code>
                </span>
              ))}{" "}
              {t(A.setupIn)} <a href="/admin?section=billing" className="font-medium underline underline-offset-2">{t(A.setupLink)}</a> {t(A.setupAfter)}
            </p>
          )}
          <p className={`mt-1.5 ${ok ? "text-muted" : ""}`}>
            {t(A.webhookBefore)}
            <a href="https://dashboard.anajakpay.com/settings" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">dashboard.anajakpay.com/settings</a>
            {t(A.webhookMiddle)} <b>Global Webhook URL</b> {t(A.webhookAfter)}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-paper px-2.5 py-1.5 text-[12px] text-ink ring-1 ring-line">{setup.webhookUrl}</code>
            <button type="button" onClick={copy} className={`inline-flex min-h-11 shrink-0 items-center rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-paper sm:min-h-9 ${ring}`}>
              {copied ? t(common.copied) : t(common.copy)}
            </button>
          </div>
          {!setup.webhookUrl.startsWith("https://") && <p className="mt-1.5 text-xs">{t(A.httpsOnly)}</p>}
        </div>
      </div>
    </section>
  );
}
