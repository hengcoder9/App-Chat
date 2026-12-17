import { requireAdmin } from "@/lib/auth";
import { adminCheckPayment } from "@/lib/billing";
import { LeaseBusyError } from "@/lib/lock";
import { admin } from "@/lib/i18n/admin";
import { getLang } from "@/lib/i18n/server-lang";
import { tr } from "@/lib/i18n";

export const dynamic = "force-dynamic";
// One call to AnajakPay (15 s at most) and a few store calls.
export const maxDuration = 30;

/**
 * Admin → Billing → "Check": asks AnajakPay about this payment now, whatever the app thinks (pending, or expired
 * in the last day), and adds the member's time if it was paid. Answers { status } as it is after the check.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const id = (await ctx.params).id;
  const lang = await getLang();
  if (!/^CH[A-Z2-7]{20}$/.test(id)) return Response.json({ error: tr(lang, admin.srv_noSuchPayment) }, { status: 404 });
  try {
    const p = await adminCheckPayment(id);
    if (!p) return Response.json({ error: tr(lang, admin.srv_noSuchPayment) }, { status: 404 });
    return Response.json({ status: p.status, applied: Boolean(p.appliedAt) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof LeaseBusyError) return Response.json({ error: tr(lang, admin.srv_paymentBusy) }, { status: 503 });
    console.error("[billing] admin check failed:", (e as Error).message);
    return Response.json({ error: tr(lang, admin.srv_couldntCheckPayment) }, { status: 503 });
  }
}
