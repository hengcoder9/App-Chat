import { requireUser } from "@/lib/auth";
import { paymentStatus } from "@/lib/billing";
import { server } from "@/lib/i18n/server";
import { trs } from "@/lib/i18n/server-lang";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * A payment's status, for the member who made it (or an admin). While it is pending this asks AnajakPay
 * (at most once every 3 s per payment, whoever asks) and adds the time as soon as it is paid.
 * Answers { payment, access } (access: the viewer's own, after any change).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = (await ctx.params).id;
  if (!/^CH[A-Z2-7]{20}$/.test(id)) return Response.json({ error: await trs(server.billingNoSuchPayment) }, { status: 404 });
  try {
    const r = await paymentStatus(id, auth);
    if (!r) return Response.json({ error: await trs(server.billingNoSuchPayment) }, { status: 404 });
    return Response.json(r, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[billing] status check failed:", (e as Error).message);
    return Response.json({ error: await trs(server.billingCouldntCheck) }, { status: 503 });
  }
}
