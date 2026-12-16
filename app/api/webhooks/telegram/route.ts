import { loadSettings } from "@/lib/config";
import { handleTelegramUpdate, webhookCallAllowed, type TgUpdate } from "@/lib/platforms/telegram";
import { isTransientError } from "@/lib/store";

/**
 * Telegram calls this when the bot receives by webhook (always on Vercel).
 * Answers: 403 without our secret; 5xx when storing failed for a temporary reason, so Telegram
 * delivers the update again (storing is idempotent); 200 otherwise, including bodies we can't use.
 */
export async function POST(req: Request) {
  try {
    await loadSettings();
  } catch (e) {
    console.error("[telegram webhook] settings unavailable:", (e as Error).message);
    return new Response("Try again later", { status: 503 });
  }
  if (!webhookCallAllowed(req.headers.get("x-telegram-bot-api-secret-token"))) {
    return new Response("Forbidden", { status: 403 });
  }
  const update = (await req.json().catch(() => null)) as TgUpdate | null;
  if (!update || typeof update !== "object") return Response.json({ ok: true });
  try {
    // Finish before answering: on serverless, work left running after the response may be lost.
    await handleTelegramUpdate(update);
  } catch (e) {
    console.error("[telegram webhook]", e);
    if (isTransientError(e)) return new Response("Try again later", { status: 503 });
  }
  return Response.json({ ok: true });
}
