import { handleCallback } from "@/lib/billing";

export const dynamic = "force-dynamic";
// AnajakPay waits 5 s per attempt and retries; the work here is a few store calls.
export const maxDuration = 30;

/*
 * AnajakPay's payment callback (the Global Webhook URL in its dashboard, or the success_url we send).
 * Public: no session. Every call is checked against the hash made with the secret key (lib/billing.ts).
 * proxy.ts lets it through without a cookie.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 64 * 1024) return Response.json({ error: "Too large" }, { status: 413 });
  try {
    const r = await handleCallback(raw);
    return Response.json(r.body, { status: r.status });
  } catch (e) {
    // Database trouble: a 5xx makes the gateway try again later.
    console.error("[billing] callback failed:", (e as Error).message);
    return Response.json({ error: "Try again" }, { status: 500 });
  }
}

/** A browser that lands here (success_url) goes back to the app. */
export async function GET(req: Request) {
  return Response.redirect(new URL("/?plans=1", req.url), 303);
}
