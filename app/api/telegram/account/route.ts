import { requireAdmin } from "@/lib/auth";
import { logoutTelegramUser } from "@/lib/platforms/telegram-user";

/** Signs this app out of your Telegram account and removes its chats from the inbox. */
export async function DELETE() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  await logoutTelegramUser();
  return Response.json({ ok: true });
}
