import crypto from "node:crypto";
import QRCode from "qrcode";
import { requireUser, roleOf } from "./auth";
import { cfg, loadSettings } from "./config";
import { LeaseBusyError, withLease } from "./lock";
import { addSubscriptionIfMissing, getPayment, getSubscription, kvGet, kvIncr, kvSet, listPayments, listSubscriptions, putPayment, putSubscription } from "./store";
import type { Access, BillingInfo, Payment, PaymentView, PlanId, PlanView, SessionUser, Subscription, User } from "./types";
import { tr, type Entry, type Lang, type Vars } from "./i18n";
import { planNameEntry } from "./i18n/billing";
import { server as srv } from "./i18n/server";
import { getLang, trs } from "./i18n/server-lang";

/*
 * Member subscriptions, paid with AnajakPay KHQR (ABA "KHQRcc" gateway). Admins always have full access, free.
 *
 * - PLANS below is the only place prices live: the browser sends a plan id, never an amount.
 * - New members get a TRIAL_DAYS trial from when they were created; members from before billing existed get it
 *   from the first time this code sees them (ensureSubscription, once, never shortening anyone's time).
 * - A payment is granted exactly once: the pending → paid change runs under the payment's lease (callback and
 *   polling may race), and the subscription remembers which payments it already added (`applied`), under the
 *   user's own lease. Subscriptions are stored apart from users, so a profile edit can't undo a payment.
 * - AnajakPay allows 50 requests a minute per merchant, for every call together (failed ones too). Calls here
 *   share a budget below that, and a 429's Retry-After pauses all of them.
 * - The secret key is never logged or sent to the browser; the profile id only ever goes into AnajakPay's URLs.
 */

const DAY = 86_400_000;
export const TRIAL_DAYS = 3;
/** How long a KHQR is valid (AnajakPay: poll for up to 3 minutes). */
const QR_VALID_MS = 3 * 60_000;
/** After the QR has expired its status is still asked for a little while (a payment made at the last second). */
const LATE_MS = 2 * 60_000;
/**
 * While a pay sheet is open AnajakPay is asked about a member's payments at most this often, however many tabs
 * (or payments) ask us; twice as slow once half of this minute's check budget is used, so several people paying
 * at once share it instead of the first ones using it up.
 */
const CHECK_EVERY_MS = 3_000;
/** A payment that is no longer on screen (lock screen opened again, admin "Check") is asked about at most this often. */
const RECHECK_EVERY_MS = 60_000;
/** Payments younger than this are still checked again when their member opens the plans (paid, no callback). */
const RECHECK_FOR_MS = 24 * 3_600_000;
/** A member may make this many QR codes per window (protects the merchant's shared rate limit). */
const CHECKOUTS_PER_WINDOW = 5;
const CHECKOUT_WINDOW_MS = 10 * 60_000;
/**
 * Calls to AnajakPay per calendar minute, for all instances together. Counted in fixed minutes, so up to twice
 * the create budget can land within 60 s around a minute's turn: 2 × 24 = 48, still under AnajakPay's 50.
 * Only calls actually made are counted (a refused one isn't), and checks stop at 20, so at least 4 calls a
 * minute are always left for making QR codes.
 */
const BUDGET = { create: 24, check: 20 } as const;
const BACKOFF_KEY = "billing:backoff";
const GATEWAY = "https://anajakpay.com/api";

/* ---------------- Plans ---------------- */

interface Plan {
  id: PlanId;
  label: string;
  months?: number;
  lifetime?: boolean;
  priceUsd: number;
}

export const PLANS: readonly Plan[] = [
  { id: "1m", label: "1 month", months: 1, priceUsd: 5 },
  { id: "3m", label: "3 months", months: 3, priceUsd: 13 },
  { id: "6m", label: "6 months", months: 6, priceUsd: 24 },
  { id: "12m", label: "12 months", months: 12, priceUsd: 45 },
  { id: "lifetime", label: "Lifetime", lifetime: true, priceUsd: 99 },
];

export const planOf = (id: unknown): Plan | undefined => PLANS.find((p) => p.id === id);
/** A plan's name in `lang` (default English; pass `await getLang()` for a request's language). */
export const planLabel = (id: PlanId, lang: Lang = "en") => (planOf(id) ? tr(lang, planNameEntry(id)) : id);

export function planViews(lang: Lang = "en"): PlanView[] {
  return PLANS.map((p) => ({
    id: p.id,
    label: planLabel(p.id, lang),
    months: p.months,
    lifetime: p.lifetime,
    priceUsd: p.priceUsd,
    perMonthUsd: p.months ? Math.round((p.priceUsd / p.months) * 100) / 100 : undefined,
    bestValue: p.id === "12m" || undefined,
  }));
}

/**
 * The amount exactly as sent to AnajakPay, used both for the form field and inside the hash (they must match).
 * Whole dollars go as plain integers ("5", "13"), which sidesteps PHP's float formatting.
 */
export const amountText = (usd: number) => (Number.isInteger(usd) ? String(usd) : usd.toFixed(2));

/* ---------------- Setup ---------------- */

function gatewayConfig(): { profileId: string; secret: string } | null {
  // Saved in Admin → Billing (encrypted), else the server environment. Needs loadSettings() first.
  const profileId = cfg("ANAJAKPAY_PROFILE_ID");
  const secret = cfg("ANAJAKPAY_SECRET");
  return profileId && secret ? { profileId, secret } : null;
}

export const paymentsSetUp = () => Boolean(gatewayConfig());

/** Names of the env vars payments still need (empty when set up). */
export function missingBillingEnv(): string[] {
  return (["ANAJAKPAY_PROFILE_ID", "ANAJAKPAY_SECRET"] as const).filter((k) => !cfg(k));
}

/**
 * Where AnajakPay sends payment callbacks: PUBLIC_URL (or this request's origin) + /api/billing/callback.
 * Needs the settings loaded (getCurrentUser / requireUser do that).
 */
export function callbackUrl(origin?: string): string {
  const base = cfg("PUBLIC_URL").replace(/\/$/, "") || origin?.replace(/\/$/, "") || "";
  return `${base}/api/billing/callback`;
}

export const NOT_SET_UP = srv.billingNotSetUp.en;

/** The same text in English and Khmer, with {placeholders} filled (kept until the request's language is known). */
const fill = (e: Entry, vars: Vars): Entry => ({ en: tr("en", e, vars), km: tr("km", e, vars) });

/* ---------------- Time and access ---------------- */

/** Adds calendar months (UTC); a day that doesn't exist in the target month becomes its last day (31 Jan + 1 → 28/29 Feb). */
export function addMonths(from: number, months: number): number {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.getTime();
}

const ADMIN_ACCESS: Access = { role: "admin", active: true, kind: "admin" };

/** What a member's subscription allows right now. */
export function accessFrom(s: Subscription | undefined, now = Date.now()): Access {
  if (!s) return { role: "member", active: false, kind: "expired" };
  if (s.lifetime) return { role: "member", active: true, kind: "lifetime" };
  const left = (until: number) => Math.max(1, Math.ceil((until - now) / DAY));
  if ((s.paidUntil ?? 0) > now) return { role: "member", active: true, kind: "paid", until: s.paidUntil, daysLeft: left(s.paidUntil!) };
  if (s.trialUntil > now) return { role: "member", active: true, kind: "trial", until: s.trialUntil, daysLeft: left(s.trialUntil) };
  const ended = Math.max(s.paidUntil ?? 0, s.trialUntil);
  return { role: "member", active: false, kind: "expired", until: ended || undefined, trialEnded: !s.paidUntil || undefined };
}

/**
 * The member's subscription; a member who has none yet (created before billing existed, or just made a member)
 * gets the trial from `trialFrom` (default: now). Stored only if still missing, so it is never shortened.
 */
async function ensureSubscription(userId: string, trialFrom = Date.now()): Promise<Subscription> {
  const found = await getSubscription(userId);
  if (found) return found;
  const now = Date.now();
  return addSubscriptionIfMissing({ userId, trialUntil: trialFrom + TRIAL_DAYS * DAY, createdAt: now, updatedAt: now });
}

/** A new member's trial runs from when they were created. */
export async function startTrial(user: User): Promise<void> {
  if (roleOf(user) === "member") await ensureSubscription(user.id, user.createdAt);
}

export async function accessOf(user: { id: string; role: "admin" | "member" }): Promise<Access> {
  if (user.role === "admin") return ADMIN_ACCESS;
  return accessFrom(await ensureSubscription(user.id));
}

/** Access of many users at once (Admin → Users). */
export async function accessOfUsers(users: User[]): Promise<Map<string, Access>> {
  const subs = new Map((await listSubscriptions()).map((s) => [s.userId, s]));
  const out = new Map<string, Access>();
  for (const u of users) {
    if (roleOf(u) === "admin") out.set(u.id, ADMIN_ACCESS);
    else out.set(u.id, accessFrom(subs.get(u.id) ?? (await ensureSubscription(u.id))));
  }
  return out;
}

export const SUBSCRIPTION_REQUIRED = "subscription_required";

/**
 * For routes that return or act on chats, messages, files, media, avatars, updates, stats or folders, and for
 * connecting new accounts: like requireUser, but a member whose trial / plan has ended gets
 * 402 { error: "subscription_required" }. Admins always pass.
 */
export async function requireActiveUser(): Promise<SessionUser | Response> {
  const user = await requireUser();
  if (user instanceof Response || user.role === "admin") return user;
  if ((await accessOf(user)).active) return user;
  return subscriptionRequired();
}

/** The 402 a member whose plan has ended gets from chat routes. */
export const subscriptionRequired = async () =>
  Response.json(
    { error: SUBSCRIPTION_REQUIRED, message: await trs(srv.billingPlanEnded) },
    { status: 402, headers: { "cache-control": "no-store" } },
  );

/**
 * GET /api/billing. With `recheck` (the API, not the page render, which must stay fast), a member's recent
 * unfinished payments are asked about again first, so a payment made while the page was closed, whose callback
 * never arrived, still unlocks; the latest open one is returned for the plans screen to keep watching.
 */
export async function billingInfo(user: SessionUser, { recheck = false } = {}): Promise<BillingInfo> {
  const openPayment = user.role === "member" && recheck ? await recheckRecent(user.id).catch(() => undefined) : undefined;
  return { access: await accessOf(user), plans: planViews(await getLang()), setUp: paymentsSetUp(), trialDays: TRIAL_DAYS, openPayment };
}

/* ---------------- Changing a subscription (always under the user's lease) ---------------- */

/** `change` edits the subscription in place; returning false leaves it as it was. */
async function changeSubscription(userId: string, change: (s: Subscription, now: number) => boolean | void): Promise<Subscription> {
  return withLease(
    `billing-sub-${userId}`,
    async () => {
      const s = await ensureSubscription(userId);
      const now = Date.now();
      if (change(s, now) === false) return s;
      s.updatedAt = now;
      await putSubscription(s);
      return s;
    },
    { ttlMs: 30_000, waitMs: 10_000, owner: crypto.randomUUID() },
  );
}

export type AdminSubscriptionAction = { action: "add"; months?: number; days?: number } | { action: "lifetime" } | { action: "end" };

/** Admin → Users: give time, lifetime, or end access now. Returns the error message for a bad request. */
export async function adminChangeSubscription(userId: string, a: AdminSubscriptionAction): Promise<Access | string> {
  const lang = await getLang();
  const ALREADY_LIFETIME = tr(lang, srv.billingTheyAlreadyLifetime);
  if (a.action === "add") {
    const months = a.months === undefined ? undefined : Number(a.months);
    const days = a.days === undefined ? undefined : Number(a.days);
    if ((months === undefined) === (days === undefined)) return tr(lang, srv.billingMonthsOrDays);
    if (months !== undefined && ![1, 3, 6, 12].includes(months)) return tr(lang, srv.billingMonthsAllowed);
    if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 366)) return tr(lang, srv.billingDaysRange);
    let lifetime = false;
    const s = await changeSubscription(userId, (s, now) => {
      if (s.lifetime) {
        lifetime = true;
        return false;
      }
      const paidActive = (s.paidUntil ?? 0) > now;
      const trialActive = !paidActive && s.trialUntil > now;
      // Extra days during a trial stay a trial; anything else becomes plan time, after what is left.
      if (trialActive && days) {
        s.trialUntil += days * DAY;
        return;
      }
      const base = Math.max(now, s.paidUntil ?? 0, trialActive ? s.trialUntil : 0);
      s.paidUntil = months ? addMonths(base, months) : base + days! * DAY;
    });
    return lifetime ? ALREADY_LIFETIME : accessFrom(s);
  }
  if (a.action === "lifetime") {
    let already = false;
    const s = await changeSubscription(userId, (s) => {
      if (s.lifetime) {
        already = true;
        return false;
      }
      s.lifetime = true;
    });
    return already ? ALREADY_LIFETIME : accessFrom(s);
  }
  if (a.action === "end") {
    const s = await changeSubscription(userId, (s, now) => {
      s.lifetime = undefined;
      if ((s.paidUntil ?? 0) > now) s.paidUntil = now;
      if (s.trialUntil > now) s.trialUntil = now;
    });
    return accessFrom(s);
  }
  return tr(lang, srv.billingUnknownAction);
}

/* ---------------- Talking to AnajakPay ---------------- */

const sha1 = (s: string) => crypto.createHash("sha1").update(s, "utf8").digest("hex");
const sha256 = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

/** Compares two hex digests in constant time. */
function hexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || !/^[0-9a-f]+$/.test(a) || !/^[0-9a-f]+$/.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** Our transaction id: "CH" + 20 random base32 characters (100 bits), unguessable. */
function newPaymentId(): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  return "CH" + [...crypto.randomBytes(20)].map((b) => A[b & 31]).join("");
}

/** A short ASCII form of a name for the payment note (no email). */
function asciiName(name: string): string {
  const s = name.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^A-Za-z0-9._]+/g, "-").replace(/^-+|-+$/g, "");
  return s.slice(0, 24).replace(/-+$/, "") || "member";
}

/** Plan label + short name, e.g. "12-months-Dara" (ASCII only, so it hashes the same on both sides). */
const remarkFor = (plan: Plan, name: string) => `${plan.label.replace(/\s+/g, "-")}-${asciiName(name)}`;

/** Seconds from a Retry-After header (seconds or an HTTP date), kept between 1 s and 5 min. */
function retryAfterSeconds(h: string | null): number {
  let s = Number(h);
  if (!Number.isFinite(s) && h) s = Math.ceil((Date.parse(h) - Date.now()) / 1000);
  return Math.min(300, Math.max(1, Number.isFinite(s) ? Math.ceil(s) : 60));
}

const callsKey = (now: number) => `billing:calls:${Math.floor(now / 60_000)}`;

/** Calls made to AnajakPay so far this minute (all instances). */
const callsThisMinute = async (now = Date.now()) => Number((await kvGet<number>(callsKey(now))) ?? 0);

/**
 * Takes one call from the shared budget; refuses while AnajakPay asked us to wait. A refused call isn't counted
 * (the counter is read first), so polls refused while the budget is used up can't crowd out QR codes.
 * Two instances racing past the read can overshoot by one each, which the margin under 50 absorbs.
 */
async function takeSlot(kind: keyof typeof BUDGET): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  const now = Date.now();
  const until = await kvGet<number>(BACKOFF_KEY);
  if (until && until > now) return { ok: false, retryAfter: Math.ceil((until - now) / 1000) };
  const refuse = { ok: false as const, retryAfter: 60 - Math.floor((now / 1000) % 60) };
  if ((await callsThisMinute(now)) >= BUDGET[kind]) return refuse;
  if ((await kvIncr(callsKey(now), 90_000)) > BUDGET[kind]) return refuse;
  return { ok: true };
}

/** `error`: in English and Khmer (AnajakPay's own message is English only). */
type GatewayAnswer = { ok: true; data: Record<string, unknown> } | { ok: false; error: Entry; retryAfter?: number };

/** POSTs a form to AnajakPay and reads its { responseCode, responseMessage, data } answer. */
async function gatewayPost(kind: keyof typeof BUDGET, endpoint: string, fields: Record<string, string>): Promise<GatewayAnswer> {
  const conf = gatewayConfig();
  if (!conf) return { ok: false, error: srv.billingNotSetUp };
  const slot = await takeSlot(kind);
  if (!slot.ok) return { ok: false, error: srv.billingBusy, retryAfter: slot.retryAfter };
  let r: Response;
  try {
    r = await fetch(`${GATEWAY}/${encodeURIComponent(conf.profileId)}/payment-gateway/v1/payments/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(fields).toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    console.error(`[billing] ${endpoint}: couldn't reach AnajakPay (${(e as Error).name})`);
    return { ok: false, error: srv.billingCantReachGateway };
  }
  if (r.status === 429) {
    const s = retryAfterSeconds(r.headers.get("retry-after"));
    await kvSet(BACKOFF_KEY, Date.now() + s * 1000, s * 1000);
    return { ok: false, error: srv.billingBusy, retryAfter: s };
  }
  const j = (await r.json().catch(() => null)) as { responseCode?: unknown; responseMessage?: unknown; data?: unknown } | null;
  if (!r.ok || !j) {
    console.error(`[billing] ${endpoint}: AnajakPay answered ${r.status}`);
    return { ok: false, error: fill(srv.billingGatewayAnswered, { status: r.status }) };
  }
  if (Number(j.responseCode) !== 0) {
    const msg = j.responseMessage == null ? undefined : String(j.responseMessage).slice(0, 200);
    console.error(`[billing] ${endpoint}: ${msg ?? srv.billingGatewayRefused.en}`);
    return { ok: false, error: msg ? { en: msg } : srv.billingGatewayRefused };
  }
  return { ok: true, data: j.data && typeof j.data === "object" ? (j.data as Record<string, unknown>) : {} };
}

/* ---------------- Payments ---------------- */

export class BillingError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

const str = (v: unknown, max = 100) => (typeof v === "string" && v ? v.slice(0, max) : typeof v === "number" ? String(v) : undefined);

/** A failed payment's stored error (English) in `lang`, when it is one of ours; AnajakPay's own text stays as it is. */
/** A payment error we saved (in English) in the reader's language; anything else passes through. */
export function storedError(error: string | undefined, lang: Lang): string | undefined {
  if (!error || lang === "en") return error;
  const ours = [srv.billingNotSetUp, srv.billingBusy, srv.billingCantReachGateway, srv.billingGatewayRefused, srv.billingGatewayNoQr].find((e) => e.en === error);
  if (ours) return tr(lang, ours);
  const answered = /^AnajakPay answered (\d+)\.$/.exec(error);
  return answered ? tr(lang, srv.billingGatewayAnswered, { status: answered[1] }) : error;
}

export function paymentView(p: Payment, lang: Lang = "en"): PaymentView {
  return {
    id: p.id,
    plan: p.plan,
    planLabel: planLabel(p.plan, lang),
    amountUsd: p.amountUsd,
    status: p.status,
    createdAt: p.createdAt,
    expiresAt: p.expiresAt,
    paidAt: p.paidAt,
    grantedUntil: p.grantedUntil,
    grantedLifetime: p.grantedLifetime,
    error: p.status === "underpaid" ? tr(lang, srv.billingUnderpaid) : p.status === "failed" ? storedError(p.error, lang) : undefined,
  };
}

export interface Checkout {
  payment: PaymentView;
  /** The KHQR text, a PNG of it (data URL, drawn here), and AnajakPay's hosted image. */
  qr: string;
  qrPng: string;
  qrUrl?: string;
  amount: string;
  expiresAt: number;
}

async function checkoutOf(p: Payment): Promise<Checkout> {
  const qrPng = await QRCode.toDataURL(p.qr!, { errorCorrectionLevel: "Q", margin: 1, width: 560 });
  return { payment: paymentView(p, await getLang()), qr: p.qr!, qrPng, qrUrl: p.qrUrl, amount: amountText(p.amountUsd), expiresAt: p.expiresAt };
}

/*
 * Leases here get an owner of their own per call: with the default (this instance), a callback and a poll handled
 * by the same process would both "hold" the lease at once.
 */

/** Changes a payment under its lease, from a fresh copy. `fn` returns false to leave it as it is. */
async function updatePayment(id: string, fn: (p: Payment) => boolean | void, waitMs = 8_000): Promise<Payment | undefined> {
  return withLease(
    `billing-pay-${id}`,
    async () => {
      const p = await getPayment(id);
      if (!p || fn(p) === false) return p;
      await putPayment(p);
      return p;
    },
    { ttlMs: 30_000, waitMs, owner: crypto.randomUUID() },
  );
}

/**
 * Makes a KHQR for a plan. A pending QR of the same plan that is still good for a minute is shown again
 * instead (unless `renew`: "Make a new QR"). One at a time per member (a short lease), so two requests at once
 * (a double tap, React's dev double effect) make one QR: the second waits and is shown the first one's.
 */
export async function createCheckout(user: SessionUser, planId: unknown, origin: string, renew: boolean): Promise<Checkout> {
  if (user.role === "admin") throw new BillingError(await trs(srv.billingAdminNoPlan), 400);
  const plan = planOf(planId);
  if (!plan) throw new BillingError(await trs(srv.billingPickPlan), 400);
  const conf = gatewayConfig();
  if (!conf) throw new BillingError(await trs(srv.billingNotSetUp), 503);
  if ((await ensureSubscription(user.id)).lifetime) throw new BillingError(await trs(srv.billingAlreadyLifetime), 409);
  const askedAt = Date.now();
  try {
    return await withLease(`billing-checkout-${user.id}`, () => makeCheckout(user, plan, conf, origin, renew, askedAt), {
      ttlMs: 30_000,
      waitMs: 20_000,
      owner: crypto.randomUUID(),
    });
  } catch (e) {
    if (e instanceof LeaseBusyError) throw new BillingError(await trs(srv.billingQrBeingMade), 409);
    throw e;
  }
}

async function makeCheckout(
  user: SessionUser,
  plan: Plan,
  conf: { profileId: string; secret: string },
  origin: string,
  renew: boolean,
  askedAt: number,
): Promise<Checkout> {
  const recent = await listPayments(5, user.id);
  // Made while this request waited, or just before it (a double tap): show that one, even with "Make a new QR".
  const fresh = recent.find((p) => p.status === "pending" && p.plan === plan.id && p.qr && p.createdAt >= askedAt - 3_000);
  if (fresh) return checkoutOf(fresh);
  if (!renew) {
    const reuse = recent.find((p) => p.status === "pending" && p.plan === plan.id && p.qr && p.expiresAt - Date.now() > 60_000);
    if (reuse) return checkoutOf(reuse);
  }
  if ((await kvIncr(`billing:checkout:${user.id}`, CHECKOUT_WINDOW_MS)) > CHECKOUTS_PER_WINDOW) {
    throw new BillingError(await trs(srv.billingTooManyQrs), 429, 120);
  }

  const now = Date.now();
  const p: Payment = { id: newPaymentId(), userId: user.id, plan: plan.id, amountUsd: plan.priceUsd, status: "pending", createdAt: now, expiresAt: now + QR_VALID_MS };
  await putPayment(p);

  const amount = amountText(plan.priceUsd);
  const successUrl = callbackUrl(origin);
  const remark = remarkFor(plan, user.name);
  const a = await gatewayPost("create", "qr-api-khqrcc", {
    transaction_id: p.id,
    amount,
    success_url: successUrl,
    remark,
    hash: sha1(conf.secret + p.id + amount + successUrl + remark),
  });
  const qr = a.ok && typeof a.data.qr === "string" && a.data.qr.length < 2000 ? a.data.qr : "";
  if (!a.ok || !qr) {
    const error = a.ok ? srv.billingGatewayNoQr : a.error;
    // Only if nothing else (a callback) changed it meanwhile.
    await updatePayment(p.id, (cur) => {
      if (cur.status !== "pending") return false;
      cur.status = "failed";
      cur.error = error.en;
    }).catch(() => {});
    const lang = await getLang();
    if (!a.ok && a.retryAfter) throw new BillingError(tr(lang, srv.billingBusyRetryIn, { s: a.retryAfter }), 429, a.retryAfter);
    throw new BillingError(tr(lang, srv.billingCouldntMakeQr, { error: tr(lang, error) }), 502);
  }
  const qrUrl = a.ok && typeof a.data.qr_url === "string" && /^https:\/\//.test(a.data.qr_url) ? a.data.qr_url : undefined;
  const saved = await updatePayment(p.id, (cur) => {
    cur.qr = qr;
    cur.qrUrl = qrUrl;
    cur.md5 = str(a.data.md5, 64);
  });
  return checkoutOf(saved ?? { ...p, qr, qrUrl });
}

interface Outcome {
  source: "callback" | "poll";
  /** The paid amount as the gateway reported it. */
  amount: unknown;
  currency?: string;
  details?: { externalRef?: string; bakonghash?: string; sender?: string };
}

/** Whether a reported payment covers the price: in USD (or no currency given) and at least the price. */
function covers(p: Payment, o: Outcome): boolean {
  const cents = Math.round(Number(o.amount) * 100);
  const usd = !o.currency || o.currency.trim().toUpperCase() === "USD";
  return usd && Number.isFinite(cents) && cents >= Math.round(p.amountUsd * 100);
}

/**
 * Records a verified payment and adds its time, exactly once. Paid is final; any other state (pending,
 * expired after its QR ran out, failed, underpaid) takes a new verified report.
 * Too little, or not in USD: "underpaid", and nothing is added.
 * A callback for a payment a status check already settled fills in the bank's details, and if it reports
 * another currency or too little, the payment is flagged for an admin (`review`).
 */
async function settlePayment(id: string, o: Outcome, waitMs = 4_000): Promise<Payment | undefined> {
  const p = await updatePayment(
    id,
    (p) => {
      if (p.status === "paid") {
        if (o.source !== "callback") return false;
        let changed = false;
        const fill = <K extends "externalRef" | "bakonghash" | "sender" | "currency">(k: K, v: string | undefined) => {
          if (v && !p[k]) {
            p[k] = v;
            changed = true;
          }
        };
        fill("externalRef", str(o.details?.externalRef));
        fill("bakonghash", str(o.details?.bakonghash));
        fill("sender", str(o.details?.sender));
        fill("currency", o.currency?.slice(0, 8));
        if (!covers(p, o) && !p.review) {
          p.review = `The bank callback reported ${str(o.amount, 20) ?? "?"} ${o.currency ?? "USD"} for this ${amountText(p.amountUsd)} USD payment, which the status check had already accepted. Check it in AnajakPay.`;
          console.warn(`[billing] payment ${p.id}: callback disagrees with the status check`);
          changed = true;
        }
        return changed;
      }
      p.paidAmount = str(o.amount, 20);
      p.currency = o.currency ? o.currency.slice(0, 8) : p.currency;
      p.externalRef = str(o.details?.externalRef) ?? p.externalRef;
      p.bakonghash = str(o.details?.bakonghash) ?? p.bakonghash;
      p.sender = str(o.details?.sender) ?? p.sender;
      p.source = o.source;
      p.paidAt = Date.now();
      if (!covers(p, o)) {
        p.status = "underpaid";
        p.error = `Paid ${p.paidAmount ?? "?"} ${p.currency ?? "USD"}, expected ${amountText(p.amountUsd)} USD.`;
        console.warn(`[billing] payment ${p.id} underpaid: ${p.error}`);
        return;
      }
      p.status = "paid";
      p.error = undefined;
    },
    waitMs,
  );
  if (!p || p.status !== "paid" || p.appliedAt) return p;
  return applyPayment(p.id, waitMs);
}

/** Adds a paid payment's time to its member (once: the subscription keeps the ids it added). */
async function applyPayment(id: string, waitMs = 4_000): Promise<Payment | undefined> {
  return withLease(
    `billing-pay-${id}`,
    async () => {
      const p = await getPayment(id);
      if (!p || p.status !== "paid" || p.appliedAt) return p;
      const plan = planOf(p.plan);
      let hadLifetime = false;
      const s = await changeSubscription(p.userId, (s, now) => {
        if (s.applied?.includes(p.id)) return false;
        hadLifetime = Boolean(s.lifetime);
        if (plan?.lifetime) s.lifetime = true;
        else if (plan?.months && !s.lifetime) s.paidUntil = addMonths(Math.max(now, s.paidUntil ?? 0), plan.months);
        s.applied = [...(s.applied ?? []), p.id].slice(-50);
      });
      p.appliedAt = Date.now();
      p.grantedLifetime = s.lifetime || undefined;
      p.grantedUntil = s.lifetime ? undefined : s.paidUntil;
      // e.g. an older QR paid after lifetime was bought, or two lifetime QRs both paid: nothing more to give.
      if (hadLifetime) p.review ??= "The member already had lifetime access when this was paid, so it added nothing. Refund it?";
      await putPayment(p);
      console.log(`[billing] payment ${p.id} (${p.plan}) added to a member's plan${hadLifetime ? " (already lifetime: flagged for review)" : ""}`);
      return p;
    },
    { ttlMs: 30_000, waitMs, owner: crypto.randomUUID() },
  );
}

/** Still worth asking AnajakPay about: pending, or expired unpaid but young enough that a payment may yet show up. */
const checkable = (p: Payment, now = Date.now()) => Boolean(p.qr) && (p.status === "pending" || (p.status === "expired" && now - p.createdAt < RECHECK_FOR_MS));

/**
 * Asks AnajakPay about a payment and grants it when paid.
 * - "poll" (an open pay sheet): pending payments only; at most once per CHECK_EVERY_MS per member (6 s once
 *   half of this minute's check budget is used).
 * - "recheck" (plans screen opened again) and "admin" (Admin → Billing → Check): also expired ones younger than a
 *   day; at most once a minute per payment (admin: once per CHECK_EVERY_MS). A payment made after its QR ran out, whose callback never came, is found this way.
 * A status check reports no currency, so it settles a payment only for exactly the price (what the QR asks for);
 * anything else is left to the hash-checked callback, which has the currency.
 */
async function checkPending(p: Payment, mode: "poll" | "recheck" | "admin"): Promise<Payment> {
  if (!paymentsSetUp() || !checkable(p) || (mode === "poll" && p.status !== "pending")) return p;
  const [key, every] =
    mode === "poll"
      ? [`billing:check:${p.userId}`, (await callsThisMinute()) >= BUDGET.check / 2 ? CHECK_EVERY_MS * 2 : CHECK_EVERY_MS]
      : mode === "recheck"
        ? [`billing:recheck:${p.id}`, RECHECK_EVERY_MS]
        : [`billing:admincheck:${p.id}`, CHECK_EVERY_MS];
  if ((await kvIncr(key, every)) > 1) return p;
  const conf = gatewayConfig()!;
  const a = await gatewayPost("check", "check-transv2-khqrcc", { transaction_id: p.id, hash: sha1(conf.secret + p.id) });
  if (!a.ok) return p;
  const status = String(a.data.status ?? "").toLowerCase();
  if (status === "success") {
    const amount = a.data.amount;
    if (amount === undefined || amount === "" || Math.round(Number(amount) * 100) !== Math.round(p.amountUsd * 100)) {
      // No amount, or not exactly the price (another currency?): the callback settles it.
      if (amount !== undefined && amount !== "") console.warn(`[billing] payment ${p.id}: status check reported ${String(amount).slice(0, 20)}; waiting for the callback`);
      return p;
    }
    try {
      return (await settlePayment(p.id, { source: "poll", amount, currency: str(a.data.currency, 8) })) ?? p;
    } catch (e) {
      if (e instanceof LeaseBusyError) return p; // the callback is settling it right now
      throw e;
    }
  }
  if (p.status === "pending" && Date.now() > p.expiresAt + LATE_MS) {
    // Still not paid well after the QR ran out. A payment reported later still counts (settlePayment, recheck).
    return (
      (await updatePayment(p.id, (cur) => {
        if (cur.status !== "pending") return false;
        cur.status = "expired";
      }).catch(() => undefined)) ?? p
    );
  }
  return p;
}

/** Paid but its time not added yet (an instance stopped half-way, or the lease was busy): finish it. */
const finishPaid = async (p: Payment): Promise<Payment> => (p.status === "paid" && !p.appliedAt ? ((await applyPayment(p.id).catch(() => p)) ?? p) : p);

/** A payment's status for its owner or an admin (null: not theirs / not found). Checks AnajakPay while pending. */
export async function paymentStatus(id: string, viewer: SessionUser): Promise<{ payment: PaymentView; access?: Access } | null> {
  let p = await getPayment(id);
  if (!p || (p.userId !== viewer.id && viewer.role !== "admin")) return null;
  if (p.status === "pending") p = await checkPending(p, "poll");
  p = await finishPaid(p);
  return { payment: paymentView(p, await getLang()), access: p.userId === viewer.id ? await accessOf(viewer) : undefined };
}

/**
 * A member's recent payments that may still turn out paid (checked again, within the shared budget), and the
 * latest one still open, for the plans screen to keep watching.
 */
async function recheckRecent(userId: string): Promise<PaymentView | undefined> {
  const now = Date.now();
  const list = (await listPayments(10, userId)).filter((p) => now - p.createdAt < RECHECK_FOR_MS);
  const settled = await Promise.all(
    list.map(async (p) => {
      try {
        if (p.status === "paid" && !p.appliedAt) return await finishPaid(p);
        // The three newest that AnajakPay may still report paid.
        if (checkable(p) && list.filter((q) => checkable(q, now)).indexOf(p) < 3) return await checkPending(p, "recheck");
      } catch (e) {
        console.error("[billing] re-checking a payment failed:", (e as Error).message);
      }
      return p;
    }),
  );
  const open = settled.find((p) => (p.status === "pending" && p.qr && Date.now() < p.expiresAt + LATE_MS) || (p.status === "paid" && !p.appliedAt));
  return open && paymentView(open, await getLang());
}

/** Admin → Billing → "Check": asks AnajakPay about one payment now (pending or recently expired), or finishes a paid one. */
export async function adminCheckPayment(id: string): Promise<Payment | null> {
  const p = await getPayment(id);
  if (!p) return null;
  return finishPaid(await checkPending(p, "admin"));
}

/* ---------------- Callback (webhook) ---------------- */

/**
 * JSON.parse that also returns the raw text of the top-level "amount" and "req_time" (the hash is made from
 * the text the gateway sent, which may be "5", "5.0" or "5.00"). Uses the reviver's source text where the
 * runtime gives it (Node 21+).
 */
function parseWithSources(raw: string): { value: unknown; sources: Record<string, string> } {
  const seen = new WeakMap<object, Record<string, string>>();
  let value: unknown;
  try {
    value = JSON.parse(raw, function (this: object, key: string, v: unknown, ctx?: { source?: string }) {
      if ((key === "amount" || key === "req_time") && typeof ctx?.source === "string" && this && typeof this === "object") {
        const m = seen.get(this) ?? {};
        m[key] = ctx.source.replace(/^"(.*)"$/, "$1");
        seen.set(this, m);
      }
      return v;
    });
  } catch {
    return { value: null, sources: {} };
  }
  return { value, sources: value && typeof value === "object" ? (seen.get(value) ?? {}) : {} };
}

/** The ways PHP may have written a number into the hashed string. */
function numberForms(v: unknown): string[] {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? [String(n), n.toFixed(2), n.toFixed(1)] : [];
}

/**
 * Handles AnajakPay's POST after a payment. Bad hash: 403. Valid (even if already handled, or not ours): 200,
 * since the gateway retries anything else. 503 when the payment is being handled right now (it retries).
 * hash = sha256(secret + req_time + transaction_id + amount + status), lowercase hex.
 */
export async function handleCallback(raw: string): Promise<{ status: number; body: Record<string, unknown> }> {
  // Public route (no session, so nothing has loaded the settings yet): the keys may be saved on /admin.
  await loadSettings();
  const conf = gatewayConfig();
  if (!conf) return { status: 503, body: { error: "Payments aren't set up." } };
  const { value, sources } = parseWithSources(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) return { status: 400, body: { error: "Send JSON." } };
  const b = value as Record<string, unknown>;
  const txn = str(b.transaction_id, 100) ?? "";
  const status = typeof b.status === "string" ? b.status : "";
  const hash = typeof b.hash === "string" ? b.hash.trim().toLowerCase() : "";
  if (!txn || !hash) return { status: 403, body: { error: "Bad hash" } };

  const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && x !== ""))];
  const reqTimes = uniq([sources.req_time, str(b.req_time, 20)]);
  const amounts = uniq([sources.amount, typeof b.amount === "string" ? b.amount : undefined, ...numberForms(b.amount)]);
  const valid = reqTimes.some((rt) => amounts.some((am) => hexEqual(sha256(conf.secret + rt + txn + am + status), hash)));
  if (!valid) {
    console.warn("[billing] callback with a bad hash refused");
    return { status: 403, body: { error: "Bad hash" } };
  }
  if (status.toUpperCase() !== "SUCCESS") return { status: 200, body: { ok: true, ignored: "status" } };
  if (!(await getPayment(txn))) {
    console.warn("[billing] callback for a transaction this app didn't make; ignored");
    return { status: 200, body: { ok: true, ignored: "unknown transaction" } };
  }
  const d = b.payment_details && typeof b.payment_details === "object" ? (b.payment_details as Record<string, unknown>) : {};
  try {
    await settlePayment(txn, {
      source: "callback",
      amount: b.amount,
      currency: str(d.currency, 8),
      details: { externalRef: str(d.externalRef), bakonghash: str(d.bakonghash), sender: str(d.sender) },
    });
  } catch (e) {
    if (e instanceof LeaseBusyError) return { status: 503, body: { error: "Busy, retry" } };
    throw e;
  }
  return { status: 200, body: { ok: true } };
}

/* ---------------- Admin ---------------- */

/** Payments, newest first, with display status: a pending QR long past its time shows as expired. */
export async function recentPayments(limit = 200): Promise<Payment[]> {
  const list = await listPayments(limit);
  const now = Date.now();
  return list.map((p) => (p.status === "pending" && now > p.expiresAt + LATE_MS ? { ...p, status: "expired" } : p));
}
