"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Access, BillingInfo, PaymentView, PlanView } from "@/lib/types";
import { formatDate, type Entry, type Lang, type Vars } from "@/lib/i18n";
import { billing, planNameEntry } from "@/lib/i18n/billing";
import { common } from "@/lib/i18n/common";
import { Icon, paths } from "./icons";
import { useLang, useT } from "./LanguageProvider";

/*
 * Member plans, paid with KHQR (AnajakPay). The same screen is the lock screen for a member whose trial or plan
 * has ended (variant "locked") and the Plan panel for everyone else (variant "panel"). Prices come from the
 * server (GET /api/billing); choosing a plan sends only its id.
 */

/** Fired on window when any request answers 402 (the member's plan has ended while the page was open). */
export const LOCKED_EVENT = "chating:subscription-required";
export const noteLocked = () => window.dispatchEvent(new Event(LOCKED_EVENT));

type T = (entry: Entry, vars?: Vars) => string;

/** "12 Jan 2027" (Khmer: "12 មករា 2027") */
export const fmtDate = (lang: Lang, ts: number) => formatDate(lang, ts, { day: "numeric", month: "short", year: "numeric" }, "en-GB");
const days = (t: T, n = 0) => t(n === 1 ? billing.daysOne : billing.daysMany, { count: n });

/** "Trial: 2 days left" / "Plan until 12 Jan 2027" (admin style: "Trial, 2 days left" / "Paid until …"). */
export function accessLabel(a: Access, t: T, lang: Lang, style: "member" | "admin" = "member"): string {
  switch (a.kind) {
    case "admin":
      return t(billing.accessAdmin);
    case "lifetime":
      return t(billing.accessLifetime);
    case "trial":
      return t(style === "admin" ? billing.accessTrialAdmin : billing.accessTrialMember, { days: days(t, a.daysLeft) });
    case "paid":
      return t(style === "admin" ? billing.accessPaidUntil : billing.accessPlanUntil, { date: a.until ? fmtDate(lang, a.until) : "…" });
    default:
      return t(billing.accessExpired);
  }
}

export type AccessTone = "ok" | "warn" | "bad";
export function accessTone(a: Access): AccessTone {
  if (!a.active) return "bad";
  if ((a.kind === "trial" || a.kind === "paid") && (a.daysLeft ?? 99) <= 2) return "warn";
  return "ok";
}

const PILL: Record<AccessTone, string> = {
  ok: "bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/20",
  warn: "bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/20",
  bad: "bg-rose-50 text-rose-700 ring-rose-600/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/20",
};
const DOT: Record<AccessTone, string> = { ok: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-rose-500" };

export function PlanPill({ access, style = "member", className = "" }: { access: Access; style?: "member" | "admin"; className?: string }) {
  const t = useT();
  const { lang } = useLang();
  const tone = accessTone(access);
  return (
    <span suppressHydrationWarning className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${PILL[tone]} ${className}`}>
      <span className={`size-1.5 rounded-full ${DOT[tone]}`} aria-hidden />
      {accessLabel(access, t, lang, style)}
    </span>
  );
}

/** Asks for GET /api/billing again (after a 402, or a payment). Null when it couldn't. */
export async function fetchBilling(): Promise<BillingInfo | null> {
  try {
    const r = await fetch("/api/billing", { cache: "no-store" });
    if (r.status === 401) {
      window.location.href = "/login";
      return null;
    }
    return r.ok ? ((await r.json()) as BillingInfo) : null;
  } catch {
    return null;
  }
}

const ring = "outline-none focus-visible:ring-2 focus-visible:ring-messenger/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface";
const btnPrimary = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-on-ink transition hover:bg-ink/85 active:scale-[0.99] disabled:opacity-40 ${ring}`;
const btnSecondary = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-paper disabled:opacity-40 ${ring}`;

/* ---------------- The plans screen ---------------- */

export function PlansScreen({ info, variant, onAccess }: { info: BillingInfo; variant: "locked" | "panel"; onAccess: (a: Access) => void }) {
  const [access, setAccess] = useState(info.access);
  useEffect(() => setAccess(info.access), [info.access]);
  const [paying, setPaying] = useState<PlanView | null>(null);
  /**
   * A payment that may still come through (a QR the sheet was closed on, or one the server found still open when
   * the screen loaded): watched by a card here, so paying with the sheet closed or after a reload still unlocks.
   */
  const [open, setOpen] = useState(info.openPayment);
  useEffect(() => setOpen(info.openPayment), [info.openPayment]);
  /** Access after a payment in the open sheet; handed to the page when the sheet closes. */
  const paidRef = useRef<Access | null>(null);

  const closeSheet = useCallback(
    (pending?: PaymentView) => {
      setPaying(null);
      if (pending) setOpen(pending);
      const a = paidRef.current;
      paidRef.current = null;
      if (a) onAccess(a);
    },
    [onAccess],
  );

  const openDone = useCallback(
    (a: Access) => {
      setOpen(undefined);
      setAccess(a);
      onAccess(a);
    },
    [onAccess],
  );
  const openGone = useCallback(() => setOpen(undefined), []);

  const onPaid = useCallback(
    (a: Access) => {
      setAccess(a);
      paidRef.current = a;
      // An active member renewing: the rest of the page can follow at once.
      if (variant === "panel") onAccess(a);
    },
    [onAccess, variant],
  );

  const t = useT();
  const monthly = info.plans.find((p) => p.months === 1)?.priceUsd;
  const locked = variant === "locked";

  return (
    <div className={`@container mx-auto w-full ${locked ? "max-w-3xl px-4 pt-8 pb-10 sm:px-6 sm:pt-14" : "px-4 py-5 sm:px-6"}`}>
      {locked && (
        <div className="text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-ink text-on-ink shadow-lg shadow-ink/20 dark:shadow-none">
            <Icon d={paths.lock} className="size-7" />
          </span>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-balance sm:text-3xl">{t(access.trialEnded ? billing.trialEndedTitle : billing.planEndedTitle)}</h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-pretty text-muted sm:text-base">{t(billing.lockedIntro)}</p>
        </div>
      )}

      <StatusCard access={access} className={locked ? "mt-7" : ""} />

      {open && !paying && (
        <OpenPaymentCard key={open.id} payment={open} plan={info.plans.find((p) => p.id === open.plan)} onShowQr={setPaying} onDone={openDone} onGone={openGone} />
      )}

      {!info.setUp && access.kind !== "lifetime" && (
        <p role="status" className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
          <Icon d={paths.alert} className="mt-0.5 size-4 shrink-0" />
          {t(billing.notSetUp)}
        </p>
      )}

      {access.kind === "lifetime" ? (
        <p className="mt-6 rounded-2xl bg-surface px-4 py-6 text-center text-sm text-muted ring-1 ring-line">{t(billing.lifetimeThanks)}</p>
      ) : (
        <>
          <h2 className="mt-8 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">{t(access.active ? billing.addTime : billing.choosePlan)}</h2>
          <ul className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
            {info.plans.map((p) => (
              <li key={p.id} className={p.lifetime ? "@lg:col-span-2 @3xl:col-span-1" : ""}>
                <PlanCard plan={p} monthly={monthly} disabled={!info.setUp} onChoose={() => setPaying(p)} />
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs leading-relaxed text-pretty text-muted">
            {t(billing.pricesNote)}
            {access.kind === "trial" ? ` ${t(billing.pricesNoteTrial)}` : access.kind === "paid" ? ` ${t(billing.pricesNotePaid)}` : ""}
          </p>
        </>
      )}

      {paying && <PaySheet plan={paying} variant={variant} onPaid={onPaid} onClose={closeSheet} />}
    </div>
  );
}

/** A payment still being waited for, outside the pay sheet: checked every few seconds until it settles. */
function OpenPaymentCard({
  payment,
  plan,
  onShowQr,
  onDone,
  onGone,
}: {
  payment: PaymentView;
  plan?: PlanView;
  onShowQr: (p: PlanView) => void;
  onDone: (a: Access) => void;
  onGone: () => void;
}) {
  const [p, setP] = useState(payment);
  const [stopAt] = useState(() =>
    payment.status === "paid" ? Date.now() + ADDING_MS : Date.now() + Math.min(6 * 60_000, Math.max(20_000, payment.expiresAt + LATE_MS - Date.now())),
  );
  const gaveUp = usePaymentWatch(payment.id, stopAt, ({ payment: q, access }) => {
    setP(q);
    if (q.status === "paid" && added(q)) {
      if (access) onDone(access);
      return true;
    }
    return q.status === "underpaid" || q.status === "failed" || q.status === "expired";
  });
  const t = useT();
  const gone = p.status === "expired" || (gaveUp && p.status === "pending");
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);
  if (gone || (p.status === "paid" && added(p))) return null;

  const problem = p.status === "underpaid" || p.status === "failed";
  // "Show QR" brings back the same QR while it is good for a while yet (the server shows it again).
  const reusable = p.status === "pending" && plan && p.expiresAt - Date.now() > 70_000 ? plan : null;
  return (
    <section
      role="status"
      aria-label={t(billing.yourPayment)}
      className={`mt-4 flex items-center gap-3 rounded-2xl border p-4 ${problem ? "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-100" : "border-messenger/20 bg-messenger/5 dark:bg-messenger/10"}`}
    >
      {problem ? (
        <Icon d={paths.alert} className="size-5 shrink-0 text-amber-700 dark:text-amber-400" />
      ) : (
        <span className="size-5 shrink-0 animate-spin rounded-full border-2 border-messenger/20 border-t-messenger" aria-hidden />
      )}
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-semibold">{t(problem ? billing.paymentNeedsLook : p.status === "paid" ? billing.paidAddingTime : billing.checkingPayment)}</div>
        <div className="text-muted">
          {problem ? (
            <>
              {p.status === "underpaid" ? t(billing.underpaid) : (p.error ?? t(billing.couldntComplete))} {t(billing.reference)} <code className="rounded bg-surface/70 px-1 text-xs">{p.id}</code>
            </>
          ) : (
            t(billing.openPaymentHint, { plan: t(planNameEntry(p.plan)), amount: p.amountUsd })
          )}
        </div>
      </div>
      {reusable && (
        <button type="button" onClick={() => onShowQr(reusable)} className={`min-h-11 shrink-0 rounded-lg border border-line bg-surface px-3 text-xs font-semibold hover:bg-paper ${ring}`}>
          {t(billing.showQr)}
        </button>
      )}
      {problem && (
        <button type="button" onClick={onGone} aria-label={t(billing.dismiss)} className={`grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface ${ring}`}>
          <Icon d={paths.close} className="size-4" />
        </button>
      )}
    </section>
  );
}

function StatusCard({ access, className = "" }: { access: Access; className?: string }) {
  const t = useT();
  const { lang } = useLang();
  const headline = t(
    access.kind === "trial"
      ? billing.freeTrial
      : access.kind === "paid"
        ? billing.paidPlan
        : access.kind === "lifetime"
          ? billing.accessLifetime
          : access.kind === "admin"
            ? billing.admin
            : access.trialEnded
              ? billing.freeTrialEnded
              : billing.planEnded,
  );
  const sub =
    access.kind === "trial" && access.until
      ? t(billing.trialLeftEnds, { days: days(t, access.daysLeft), date: fmtDate(lang, access.until) })
      : access.kind === "paid" && access.until
        ? t(billing.runsUntil, { date: fmtDate(lang, access.until) })
        : access.kind === "lifetime" || access.kind === "admin"
          ? t(billing.fullAccessForever)
          : access.until
            ? t(billing.endedOn, { date: fmtDate(lang, access.until) })
            : t(billing.choosePlanToContinue);
  const tone = accessTone(access);
  return (
    <section className={`flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-sm ${className}`} aria-label={t(billing.currentPlan)}>
      <span className={`grid size-11 shrink-0 place-items-center rounded-xl ${tone === "bad" ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400" : tone === "warn" ? "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400"}`}>
        <Icon d={tone === "bad" ? paths.lock : paths.card} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium tracking-wide text-muted uppercase">{t(billing.currentPlan)}</div>
        <div className="truncate font-semibold">{headline}</div>
        <div suppressHydrationWarning className="truncate text-sm text-muted">{sub}</div>
      </div>
      <PlanPill access={access} className="hidden @sm:inline-flex" />
    </section>
  );
}

function PlanCard({ plan: p, monthly, disabled, onChoose }: { plan: PlanView; monthly?: number; disabled: boolean; onChoose: () => void }) {
  const t = useT();
  const label = t(planNameEntry(p.id));
  const save = p.months && p.months > 1 && monthly ? Math.round((1 - p.priceUsd / (monthly * p.months)) * 100) : 0;
  const per = p.lifetime ? t(billing.oncePerLifetime) : t(billing.perMonth, { price: (p.perMonthUsd ?? p.priceUsd).toFixed(2) });
  return (
    <button
      type="button"
      onClick={onChoose}
      disabled={disabled}
      aria-label={`${label}: $${p.priceUsd}${p.lifetime ? ` ${t(billing.ariaOnce)}` : `, ${per}`}${p.bestValue ? `, ${t(billing.ariaBestValue)}` : ""}`}
      className={`group relative flex h-full min-h-[4.5rem] w-full items-center gap-3 rounded-2xl border bg-surface p-4 text-left transition hover:-translate-y-px hover:shadow-md active:translate-y-0 disabled:pointer-events-none disabled:opacity-50 @lg:flex-col @lg:items-stretch @lg:p-5 ${
        p.bestValue ? "border-messenger shadow-md ring-2 ring-messenger/15" : "border-line shadow-sm"
      } ${ring}`}
    >
      {p.bestValue && (
        <span className="absolute -top-2.5 right-4 rounded-full bg-messenger px-2.5 py-0.5 text-[10.5px] font-bold tracking-wide text-white uppercase shadow-sm @lg:right-auto @lg:left-5">{t(billing.bestValue)}</span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold">{label}</span>
          {save > 0 && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{t(billing.savePct, { pct: save })}</span>}
        </span>
        <span className="mt-0.5 block text-sm text-muted">{per}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2 @lg:mt-3 @lg:items-end @lg:justify-between">
        <span className="text-2xl font-bold tracking-tight tabular-nums @lg:text-3xl">${p.priceUsd}</span>
        <span className={`grid size-9 place-items-center rounded-full transition @lg:size-auto @lg:rounded-xl @lg:px-4 @lg:py-2 @lg:text-sm @lg:font-semibold ${p.bestValue ? "bg-messenger text-white" : "bg-paper text-ink group-hover:bg-ink group-hover:text-on-ink"}`}>
          <span className="hidden @lg:inline">{t(billing.choose)}</span>
          <Icon d={paths.chevron} className="size-4 @lg:hidden" />
        </span>
      </span>
    </button>
  );
}

/* ---------------- Paying: the KHQR sheet ---------------- */

interface CheckoutData {
  paymentId: string;
  payment: PaymentView;
  qrPng: string;
  qrUrl?: string;
  amount: string;
  expiresAt: number;
  now: number;
}

interface PaymentAnswer {
  payment: PaymentView;
  access?: Access;
}

type Phase =
  | { s: "loading" }
  | { s: "error"; msg: string; retryUntil?: number }
  | { s: "qr"; c: CheckoutData; expiresLocal: number }
  /** adding: paid, but the member's time isn't added yet (still being checked). */
  | { s: "paid"; p: PaymentView; access?: Access; adding: boolean }
  | { s: "problem"; p: PaymentView };

/** The QR is asked about again for this long after it ran out (a payment made at the last second). */
const LATE_MS = 2 * 60_000;
const POLL_MS = 3000;
/** Paid but the time not added yet: keep asking this long (the server finishes it at the next check). */
const ADDING_MS = 10 * 60_000;

/** The time of a paid payment has been added to the member's plan. */
const added = (p: PaymentView) => Boolean(p.grantedUntil || p.grantedLifetime);

/**
 * Asks about a payment every 3 s while the tab is in front (and at once when it comes back, e.g. from the bank
 * app), never while hidden. `onAnswer` returns true to stop. Returns true once it gave up (`stopAt` passed).
 */
function usePaymentWatch(id: string | null, stopAt: number, onAnswer: (a: PaymentAnswer) => boolean): boolean {
  const [gaveUp, setGaveUp] = useState(false);
  const cb = useRef(onAnswer);
  useEffect(() => {
    cb.current = onAnswer;
  });
  useEffect(() => {
    setGaveUp(false);
    if (!id) return;
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (stopped) return;
      if (Date.now() >= stopAt) {
        stopped = true;
        setGaveUp(true);
        return;
      }
      // Hidden: nothing until the tab is in front again (wake below).
      if (document.visibilityState === "visible") timer = setTimeout(() => void tick(), POLL_MS);
    };
    const tick = async () => {
      if (stopped || running) return;
      running = true;
      clearTimeout(timer);
      try {
        const r = await fetch(`/api/billing/payments/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (r.status === 401) {
          stopped = true;
          window.location.href = "/login";
          return;
        }
        const j = r.ok ? ((await r.json().catch(() => null)) as PaymentAnswer | null) : null;
        if (!stopped && j?.payment && cb.current(j)) stopped = true;
      } catch {
        // The next check follows.
      } finally {
        running = false;
      }
      schedule();
    };
    schedule();
    const wake = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [id, stopAt]);
  return gaveUp;
}

function PaySheet({
  plan,
  variant,
  onPaid,
  onClose,
}: {
  plan: PlanView;
  variant: "locked" | "panel";
  onPaid: (a: Access) => void;
  /** `open`: the QR shown, still waiting for its payment (the plans screen keeps an eye on it). */
  onClose: (open?: PaymentView) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const planName = t(planNameEntry(plan.id));
  const [phase, setPhase] = useState<Phase>({ s: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const [watch, setWatch] = useState<{ id: string; stopAt: number } | null>(null);
  /** The server said this QR expired unpaid. */
  const [expiredSeen, setExpiredSeen] = useState(false);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const onPaidRef = useRef(onPaid);
  useEffect(() => {
    onPaidRef.current = onPaid;
  });
  /** Only the latest request's answer counts (a double tap, React's dev double effect, closing while loading). */
  const reqRef = useRef<{ seq: number; ctl?: AbortController }>({ seq: 0 });
  /** Paid, and the longer wait for its time to be added has started. */
  const addingRef = useRef(false);

  const start = useCallback(
    async (renew: boolean) => {
      reqRef.current.ctl?.abort();
      const ctl = new AbortController();
      const seq = ++reqRef.current.seq;
      reqRef.current.ctl = ctl;
      const current = () => seq === reqRef.current.seq;
      setPhase({ s: "loading" });
      setWatch(null);
      setExpiredSeen(false);
      addingRef.current = false;
      try {
        const r = await fetch("/api/billing/checkout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ plan: plan.id, renew }),
          signal: ctl.signal,
        });
        if (!current()) return;
        if (r.status === 401) return void (window.location.href = "/login");
        const j = (await r.json().catch(() => null)) as (CheckoutData & { error?: string; retryAfter?: number }) | null;
        if (!current()) return;
        if (!r.ok || !j?.qrPng) {
          const wait = Number(j?.retryAfter ?? r.headers.get("retry-after"));
          return setPhase({
            s: "error",
            msg: j?.error ?? tRef.current(billing.couldntMakeQrStatus, { status: r.status }),
            retryUntil: Number.isFinite(wait) && wait > 0 ? Date.now() + wait * 1000 : undefined,
          });
        }
        const expiresLocal = Date.now() + (j.expiresAt - j.now);
        setPhase({ s: "qr", c: j, expiresLocal });
        setWatch({ id: j.paymentId, stopAt: expiresLocal + LATE_MS + 10_000 });
      } catch {
        if (current() && !ctl.signal.aborted) setPhase({ s: "error", msg: tRef.current(common.cantReachServer) });
      }
    },
    [plan.id],
  );

  useEffect(() => {
    void start(false);
    const req = reqRef.current;
    return () => {
      req.seq++;
      req.ctl?.abort();
    };
  }, [start]);

  /** Closing while a QR is still being waited for hands it to the plans screen, which keeps checking it. */
  const close = useCallback(() => {
    const open = phase.s === "qr" && !expiredSeen ? phase.c.payment : phase.s === "paid" && phase.adding ? phase.p : undefined;
    onClose(open);
  }, [phase, expiredSeen, onClose]);

  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [close]);

  // Countdown (and the wait before "Try again" after "busy").
  const ticking = phase.s === "qr" || (phase.s === "error" && Boolean(phase.retryUntil));
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);

  // Waiting for the payment: the server asks AnajakPay (and also hears its callback).
  const gaveUp = usePaymentWatch(watch?.id ?? null, watch?.stopAt ?? 0, ({ payment: p, access }) => {
    if (p.status === "paid") {
      const done = added(p);
      // Just paid, time still being added: keep asking a while longer.
      if (!done && !addingRef.current) {
        addingRef.current = true;
        setWatch({ id: p.id, stopAt: Date.now() + ADDING_MS });
      }
      setPhase({ s: "paid", p, access, adding: !done });
      if (done && access) onPaidRef.current(access);
      return done;
    }
    if (p.status === "underpaid" || p.status === "failed") {
      setPhase({ s: "problem", p });
      return true;
    }
    if (p.status === "expired") {
      setExpiredSeen(true);
      return true;
    }
    return false;
  });

  // Locked page: after a moment, carry on to the chats by itself.
  const paidDone = phase.s === "paid" && !phase.adding;
  useEffect(() => {
    if (!paidDone || variant !== "locked") return;
    const t = setTimeout(() => onClose(), 6000);
    return () => clearTimeout(t);
  }, [paidDone, variant, onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="animate-pop scroll-thin max-h-[94dvh] w-full overflow-y-auto rounded-t-3xl bg-surface shadow-2xl sm:max-w-[400px] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden />
        <div className="flex items-center gap-3 px-5 pt-3 pb-1 sm:pt-5">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-bold tracking-tight">
              {t(billing.payTitle, { price: plan.priceUsd, plan: planName })}
            </h2>
            <p className="text-xs text-muted">{t(plan.lifetime ? billing.payLifetimeSub : billing.paySub)}</p>
          </div>
          <button ref={closeRef} type="button" onClick={close} aria-label={t(common.close)} className={`-mr-2 grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-paper hover:text-ink ${ring}`}>
            <Icon d={paths.close} />
          </button>
        </div>

        <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]">
          {phase.s === "loading" && (
            <div className="grid place-items-center py-14 text-center" role="status">
              <span className="size-8 animate-spin rounded-full border-[3px] border-line border-t-ink" aria-hidden />
              <p className="mt-3 text-sm text-muted">{t(billing.makingQr)}</p>
            </div>
          )}

          {phase.s === "error" && (
            <div className="py-8 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                <Icon d={paths.alert} />
              </span>
              <p role="alert" className="mx-auto mt-3 max-w-xs text-sm text-ink/80">{phase.msg}</p>
              {/* Not "renew": a QR the server did make (the answer got lost) is shown again instead of a new one. */}
              <button type="button" disabled={(phase.retryUntil ?? 0) > now} onClick={() => void start(false)} className={`${btnPrimary} mt-5 w-full`}>
                {(phase.retryUntil ?? 0) > now ? t(billing.tryAgainIn, { s: Math.ceil((phase.retryUntil! - now) / 1000) }) : t(common.tryAgain)}
              </button>
            </div>
          )}

          {phase.s === "qr" && <QrView c={phase.c} plan={plan} planName={planName} expiresLocal={phase.expiresLocal} now={now} gaveUp={gaveUp || expiredSeen} onRenew={() => void start(true)} />}

          {phase.s === "paid" && phase.adding && (
            <div className="grid place-items-center py-10 text-center" role="status">
              <span className="size-8 animate-spin rounded-full border-[3px] border-emerald-100 border-t-emerald-600 dark:border-emerald-500/20 dark:border-t-emerald-400" aria-hidden />
              <h3 className="mt-4 text-lg font-bold tracking-tight">{t(billing.paidAddingTime)}</h3>
              <p className="mt-1 max-w-xs text-sm text-muted">{t(billing.paidCameThrough)}</p>
            </div>
          )}

          {phase.s === "paid" && !phase.adding && (
            <div className="py-6 text-center" role="status">
              <span className="mx-auto grid size-16 place-items-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60 dark:bg-emerald-500/15 dark:text-emerald-400 dark:ring-emerald-500/10">
                <Icon d={paths.check} className="size-8" />
              </span>
              <h3 className="mt-5 text-xl font-bold tracking-tight">{t(billing.paidThanks)}</h3>
              <p suppressHydrationWarning className="mt-1 text-sm text-muted">
                {phase.access?.kind === "lifetime" || phase.p.grantedLifetime
                  ? t(billing.nowLifetime)
                  : phase.access?.until || phase.p.grantedUntil
                    ? t(billing.planRunsUntil, { date: fmtDate(lang, (phase.access?.until ?? phase.p.grantedUntil)!) })
                    : t(billing.planUpdated)}
              </p>
              <button type="button" onClick={() => onClose()} className={`${btnPrimary} mt-6 w-full`}>{t(variant === "locked" ? billing.openMyChats : common.done)}</button>
            </div>
          )}

          {phase.s === "problem" && (
            <div className="py-8 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-full bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                <Icon d={paths.alert} />
              </span>
              <p role="alert" className="mx-auto mt-3 max-w-xs text-sm text-ink/80">
                {phase.p.status === "underpaid" ? t(billing.underpaid) : (phase.p.error ?? t(billing.paymentCouldntComplete))} {t(billing.paymentReference)} <code className="rounded bg-paper px-1 text-xs">{phase.p.id}</code>
              </p>
              <button type="button" onClick={() => onClose()} className={`${btnSecondary} mt-5 w-full`}>{t(common.close)}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The KHQR card (in KHQR's own red), the countdown and "Waiting for payment…". */
function QrView({
  c,
  plan,
  planName,
  expiresLocal,
  now,
  gaveUp,
  onRenew,
}: {
  c: CheckoutData;
  plan: PlanView;
  planName: string;
  expiresLocal: number;
  now: number;
  gaveUp: boolean;
  onRenew: () => void;
}) {
  const t = useT();
  const total = Math.max(1, c.expiresAt - c.payment.createdAt);
  const left = Math.max(0, expiresLocal - now);
  const expired = left <= 0;
  const mm = Math.floor(left / 60_000);
  const ss = String(Math.floor((left % 60_000) / 1000)).padStart(2, "0");
  return (
    <div>
      {/* The KHQR card as the KHQR guideline draws it: red header with the logo and its corner tag, merchant and
          amount, a dashed tear line, then the code with the currency mark in the middle. */}
      <div className="mx-auto w-full max-w-[290px] overflow-hidden rounded-[22px] bg-white text-ink shadow-[0_12px_40px_-12px_rgba(15,20,25,0.28)] ring-1 ring-black/5 [--color-ink:#0f1419] [--color-on-ink:#ffffff] [--color-surface:#ffffff] dark:shadow-none">
        <div className="relative grid h-[52px] place-items-center bg-[#E1232E]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/pay/khqr-logo.svg" alt="KHQR" width={72} height={17} className="h-[17px] w-auto" />
        </div>
        <div className="relative">
          {/* The corner tag hanging off the header's right end. */}
          <span aria-hidden className="absolute top-0 right-0 size-6 bg-[#E1232E] [clip-path:polygon(0_0,100%_0,100%_100%)]" />
          <div className="px-6 pt-4 pb-3.5">
            <div className="truncate pr-6 text-[13px] text-ink/80">Chating · {planName}</div>
            <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
              <span className="text-[28px] leading-none font-bold tracking-tight">{Number(c.amount).toFixed(2)}</span>
              <span className="text-xs font-medium text-ink/60">USD</span>
            </div>
          </div>
        </div>
        <div className="border-t-2 border-dashed border-black/15" aria-hidden />
        <div className="relative px-6 pt-5 pb-6">
          <div className={`relative mx-auto aspect-square w-full max-w-[220px] transition ${expired ? "opacity-15 blur-[2px]" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={c.qrPng} alt={t(billing.qrAlt, { amount: c.amount })} className="size-full" />
            {/* USD mark in the middle (the code is made with enough error correction to carry it). */}
            <span aria-hidden className="absolute top-1/2 left-1/2 grid size-[15%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black text-[min(4.2vw,17px)] font-bold text-white ring-[3px] ring-white">
              $
            </span>
          </div>
          {expired && (
            <div className="absolute inset-0 grid place-items-center p-4 text-center">
              <div>
                <p className="text-sm font-semibold">{t(billing.qrExpired)}</p>
                <button type="button" onClick={onRenew} className={`${btnPrimary} mt-3`}>
                  <Icon d={paths.refresh} className="size-4" />
                  {t(billing.makeNewQr)}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="mx-auto mt-4 max-w-[270px] text-center text-[13px] leading-snug text-balance text-muted">{t(billing.scanWith)}</p>
      <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-muted">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/pay/bakong.svg" alt="" width={18} height={18} className="size-[18px]" />
        {t(billing.bakong)}
      </p>

      {!expired ? (
        <div className="mx-auto mt-3 max-w-[290px]">
          <div className="flex items-center justify-between text-xs text-muted">
            <span className="flex items-center gap-2" role="status">
              <span className="relative flex size-2.5" aria-hidden>
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
              </span>
              {t(billing.waitingForPayment)}
            </span>
            <span className="tabular-nums" aria-label={t(billing.qrValidFor, { mm, ss })}>
              {mm}:{ss}
            </span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-paper" aria-hidden>
            <div className="h-full rounded-full bg-ink/70 transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
          </div>
        </div>
      ) : (
        <p className="mx-auto mt-2 max-w-[290px] text-center text-xs text-pretty text-muted">
          {t(gaveUp ? billing.noPaymentForQr : billing.alreadyPaid)}
        </p>
      )}

      <div className="mx-auto mt-5 max-w-[290px]">
        <a href={c.qrPng} download={`khqr-${plan.id}-${c.amount}usd.png`} className={`${btnSecondary} w-full`}>
          <Icon d={paths.download} className="size-4" />
          {t(billing.downloadQr)}
        </a>
        <p className="mt-2 text-center text-[11px] leading-relaxed text-pretty text-muted">
          {t(billing.payOnPhoneHint)}
        </p>
      </div>
    </div>
  );
}

/* ---------------- Around the app ---------------- */

/** The Plan panel over the inbox (members): the same screen, beside the chats. */
export function PlansPanel({ info, onClose, onAccess }: { info: BillingInfo; onClose: () => void; onAccess: (a: Access) => void }) {
  const t = useT();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector('[role="dialog"][aria-modal="true"]') && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="scroll-thin h-full w-full max-w-2xl overflow-y-auto bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface/95 px-5 py-3 backdrop-blur">
          <h2 className="text-lg font-semibold">{t(billing.yourPlan)}</h2>
          <button type="button" onClick={onClose} className={`-mr-2 grid size-11 place-items-center rounded-xl text-muted hover:bg-paper ${ring}`} aria-label={t(common.close)}>
            <Icon d={paths.close} />
          </button>
        </div>
        <div className="pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
          <PlansScreen info={info} variant="panel" onAccess={onAccess} />
        </div>
      </div>
    </div>
  );
}

/** A gentle note in the inbox when 2 days or less are left. Hidden for this tab once dismissed. */
export function PlanEndingBanner({ access, onPlans }: { access: Access; onPlans: () => void }) {
  const t = useT();
  const key = `plan-banner:${access.kind}:${access.until ?? 0}`;
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    setHidden(sessionStorage.getItem(key) === "1");
  }, [key]);
  const ending = access.active && (access.kind === "trial" || access.kind === "paid") && (access.daysLeft ?? 99) <= 2;
  if (!ending || hidden) return null;
  const trial = access.kind === "trial";
  const ends =
    access.daysLeft === 1
      ? t(trial ? billing.trialEndsWithinDay : billing.planEndsWithinDay)
      : t(trial ? billing.trialEndsIn : billing.planEndsIn, { days: days(t, access.daysLeft) });
  return (
    <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl border border-messenger/20 bg-messenger/5 py-1.5 dark:bg-messenger/10 pr-1 pl-3 text-xs text-ink">
      <Icon d={paths.clock} className="size-4 shrink-0 text-messenger" />
      <span className="min-w-0 flex-1">
        <b>{ends}</b> {t(billing.keepChatsOpen)}
      </span>
      <button type="button" onClick={onPlans} className={`min-h-11 shrink-0 rounded-lg px-2.5 font-semibold text-messenger hover:bg-messenger/10 ${ring}`}>
        {t(billing.seePlans)}
      </button>
      <button
        type="button"
        onClick={() => {
          sessionStorage.setItem(key, "1");
          setHidden(true);
        }}
        aria-label={t(billing.dismiss)}
        className={`grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface ${ring}`}
      >
        <Icon d={paths.close} className="size-4" />
      </button>
    </div>
  );
}

/** Settings: your plan in one line, with a way to the plans (members only). */
export function PlanSettingsCard({ access, onPlans }: { access: Access; onPlans: () => void }) {
  const t = useT();
  return (
    <section className="flex items-center gap-3 rounded-2xl border border-line p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-paper text-ink ring-1 ring-line">
        <Icon d={paths.card} className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{t(billing.plan)}</h3>
        <PlanPill access={access} className="mt-1" />
      </div>
      <button type="button" onClick={onPlans} className={`min-h-11 shrink-0 rounded-lg border border-line px-3 text-xs font-semibold hover:bg-paper ${ring}`}>
        {t(access.kind === "lifetime" ? billing.view : access.active ? billing.addTime : billing.seePlans)}
      </button>
    </section>
  );
}
