import { loadSettings } from "@/lib/config";
import { handleMessengerWebhook, noteWebhookEvent, noteWebhookVerified, verifySignature, verifySubscription } from "@/lib/platforms/messenger";

/** Settings must be readable: without them the verify token / App secret checks can't be trusted. */
async function settingsReady(): Promise<boolean> {
  try {
    await loadSettings();
    return true;
  } catch (e) {
    console.error("[messenger webhook] settings unavailable:", (e as Error).message);
    return false;
  }
}

/** Meta calls GET once to verify the webhook URL. */
export async function GET(req: Request) {
  if (!(await settingsReady())) return new Response("Try again later", { status: 503 });
  const challenge = verifySubscription(new URL(req.url).searchParams);
  if (!challenge) return new Response("Forbidden", { status: 403 });
  // Shown in Settings, so the admin can see Meta accepted the webhook.
  await noteWebhookVerified();
  return new Response(challenge);
}

/**
 * Meta calls POST for every message event. Answers 5xx when storing failed for a temporary reason,
 * so Meta sends it again (storing is idempotent); 200 otherwise, including bodies we can't use
 * (a bad body retried forever would get the webhook disabled).
 */
export async function POST(req: Request) {
  if (!(await settingsReady())) return new Response("Try again later", { status: 503 });
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new Response("Bad signature", { status: 401 });
  }
  await noteWebhookEvent();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("EVENT_RECEIVED");
  }
  try {
    // Stored before answering: on serverless, work left running after the response may be lost.
    await handleMessengerWebhook(body as Parameters<typeof handleMessengerWebhook>[0]);
  } catch (e) {
    // handleMessengerWebhook only throws for temporary failures (it logs and skips the rest).
    console.error("[messenger webhook]", e);
    return new Response("Try again later", { status: 503 });
  }
  return new Response("EVENT_RECEIVED");
}
