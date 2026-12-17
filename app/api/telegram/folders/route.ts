import { requireActiveUser } from "@/lib/billing";
import { ownerMaps } from "@/lib/ownership";
import { telegramFolders } from "@/lib/platforms/telegram-user";
import type { TgFolder } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The chat folders of each connected Telegram account the user owns (admins: all), as the last sync
 * stored them (no Telegram call here). { accounts: { <account id>: TgFolder[] } }
 */
export async function GET() {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const [all, maps] = await Promise.all([telegramFolders(), ownerMaps()]);
  const accounts: Record<string, TgFolder[]> = {};
  for (const [acct, list] of Object.entries(all)) if (auth.role === "admin" || maps.tg[acct] === auth.id) accounts[acct] = list;
  return Response.json({ accounts });
}
