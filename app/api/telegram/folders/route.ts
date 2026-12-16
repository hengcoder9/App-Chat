import { requireUser } from "@/lib/auth";
import { telegramFolders } from "@/lib/platforms/telegram-user";
import type { TgFolder } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The chat folders of each connected Telegram account, as the last sync stored them (no Telegram call here).
 * { accounts: { <account id>: TgFolder[] } }
 */
export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const accounts: Record<string, TgFolder[]> = await telegramFolders();
  return Response.json({ accounts });
}
