import { handleTelegramUpdate, type TgUpdate } from "@/lib/platforms/telegram";
import { cfg } from "@/lib/config";

/** Telegram calls this when TELEGRAM_MODE=webhook. */
export async function POST(req: Request) {
  const secret = cfg("TELEGRAM_WEBHOOK_SECRET");
  if (secret && req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return new Response("Forbidden", { status: 403 });
  }
  try {
    handleTelegramUpdate((await req.json()) as TgUpdate);
  } catch (e) {
    console.error("[telegram webhook]", e);
  }
  return Response.json({ ok: true });
}
