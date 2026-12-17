import { requireAdmin, roleOf } from "@/lib/auth";
import { adminChangeSubscription, type AdminSubscriptionAction } from "@/lib/billing";
import { LeaseBusyError } from "@/lib/lock";
import { getUser } from "@/lib/store";
import { admin } from "@/lib/i18n/admin";
import { getLang } from "@/lib/i18n/server-lang";
import { tr } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/**
 * Admin → Users: change a member's plan by hand.
 * Body: { action: "add", months: 1|3|6|12 } | { action: "add", days } | { action: "lifetime" } | { action: "end" }.
 * Answers { access } as it is now.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  const user = await getUser((await ctx.params).id);
  if (!user) return Response.json({ error: tr(lang, admin.srv_notFound) }, { status: 404 });
  if (roleOf(user) === "admin") return Response.json({ error: tr(lang, admin.srv_adminsFullAccess) }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as AdminSubscriptionAction;
  try {
    const r = await adminChangeSubscription(user.id, b);
    if (typeof r === "string") return Response.json({ error: r }, { status: 400 });
    return Response.json({ access: r });
  } catch (e) {
    if (e instanceof LeaseBusyError) return Response.json({ error: tr(lang, admin.srv_planBusy) }, { status: 503 });
    throw e;
  }
}
