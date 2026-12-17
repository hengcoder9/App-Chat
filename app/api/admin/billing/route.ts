import { requireAdmin } from "@/lib/auth";
import { callbackUrl, missingBillingEnv, planLabel, recentPayments, storedError } from "@/lib/billing";
import { listUsers } from "@/lib/store";
import { admin } from "@/lib/i18n/admin";
import { tr } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";

export const dynamic = "force-dynamic";

/** Admin → Billing: whether payments are set up (and what to add), and the latest payments. */
export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const [payments, users] = await Promise.all([recentPayments(200), listUsers()]);
  const names = new Map(users.map((u) => [u.id, u.name]));
  const lang = await getLang();
  const deletedUser = tr(lang, admin.srv_deletedUser);
  return Response.json(
    {
      setup: { configured: missingBillingEnv().length === 0, missing: missingBillingEnv(), webhookUrl: callbackUrl(new URL(req.url).origin) },
      payments: payments.map((p) => ({
        id: p.id,
        userId: p.userId,
        userName: names.get(p.userId) ?? deletedUser,
        plan: p.plan,
        planLabel: planLabel(p.plan, lang),
        amountUsd: p.amountUsd,
        status: p.status,
        createdAt: p.createdAt,
        paidAt: p.paidAt,
        appliedAt: p.appliedAt,
        grantedUntil: p.grantedUntil,
        grantedLifetime: p.grantedLifetime,
        source: p.source,
        paidAmount: p.paidAmount,
        currency: p.currency,
        externalRef: p.externalRef,
        error: storedError(p.error, lang),
        review: p.review,
      })),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
