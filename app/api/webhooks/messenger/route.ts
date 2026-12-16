import { handleMessengerWebhook, verifySignature, verifySubscription } from "@/lib/platforms/messenger";

/** Meta calls GET once to verify the webhook URL. */
export function GET(req: Request) {
  const challenge = verifySubscription(new URL(req.url).searchParams);
  return challenge ? new Response(challenge) : new Response("Forbidden", { status: 403 });
}

/** Meta calls POST for every message event. Must answer 200 fast. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new Response("Bad signature", { status: 401 });
  }
  try {
    await handleMessengerWebhook(JSON.parse(raw));
  } catch (e) {
    console.error("[messenger webhook]", e);
  }
  return new Response("EVENT_RECEIVED");
}
