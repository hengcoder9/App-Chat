import { requireUser } from "@/lib/auth";
import { demoEnabled } from "@/lib/demo";
import { messengerStatus } from "@/lib/platforms/messenger";
import { telegramStatus } from "@/lib/platforms/telegram";
import { telegramUserStatus } from "@/lib/platforms/telegram-user";
import type { AppStatus } from "@/lib/types";
import { cfg } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const status: AppStatus = {
    telegram: telegramStatus(),
    telegramUser: telegramUserStatus(),
    messenger: await messengerStatus(),
    demo: demoEnabled(),
    publicUrl: cfg("PUBLIC_URL") || undefined,
  };
  return Response.json(status);
}
