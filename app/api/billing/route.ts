import { requireUser } from "@/lib/auth";
import { billingInfo } from "@/lib/billing";

export const dynamic = "force-dynamic";
// May ask AnajakPay about a member's recent unfinished payments first (15 s at most each, in parallel).
export const maxDuration = 30;

/**
 * Your plan (admins: always full access), the plans on offer and whether payments are set up. Works while locked.
 * For members it first checks again recent payments that may have been paid without a callback (openPayment).
 */
export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  return Response.json(await billingInfo(auth, { recheck: true }), { headers: { "cache-control": "no-store" } });
}
