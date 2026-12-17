import { requireUser } from "@/lib/auth";
import { BillingError, createCheckout } from "@/lib/billing";
import { server } from "@/lib/i18n/server";
import { trs } from "@/lib/i18n/server-lang";

export const dynamic = "force-dynamic";
// One call to AnajakPay (15 s at most) and a few store calls.
export const maxDuration = 30;

/**
 * Body: { plan: "1m" | "3m" | "6m" | "12m" | "lifetime", renew?: true }. Never an amount: the price comes from
 * lib/billing.ts. Answers { payment, qr, qrPng, qrUrl, amount, expiresAt }. Members only; works while locked.
 */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const b = (await req.json().catch(() => ({}))) as { plan?: unknown; renew?: unknown };
  try {
    const c = await createCheckout(auth, b.plan, new URL(req.url).origin, b.renew === true);
    // now: the server's clock, so the browser's countdown isn't thrown off by its own.
    return Response.json({ ...c, paymentId: c.payment.id, now: Date.now() }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof BillingError) {
      const headers: Record<string, string> = e.retryAfter ? { "retry-after": String(e.retryAfter) } : {};
      return Response.json({ error: e.message, retryAfter: e.retryAfter }, { status: e.status, headers });
    }
    console.error("[billing] checkout failed:", (e as Error).message);
    return Response.json({ error: await trs(server.billingCouldntStart) }, { status: 500 });
  }
}
