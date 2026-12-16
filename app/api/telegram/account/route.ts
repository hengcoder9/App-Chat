import { requireAdmin } from "@/lib/auth";
import { listAccounts, logoutTelegramUser, TelegramBusyError } from "@/lib/platforms/telegram-user";
import { parseAccount } from "@/lib/tg-accounts";

// Waits up to 25 s for the account, connects (≤20 s), signs out (≤10 s), disconnects (≤8 s), then removes the chats.
export const maxDuration = 120;

/** Signs this app out of one Telegram account (?id=<account>, default "main") and removes its chats from the inbox. */
export async function DELETE(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const acct = parseAccount(new URL(req.url).searchParams.get("id"));
  if (!acct || !(await listAccounts()).includes(acct)) return Response.json({ error: "No such Telegram account." }, { status: 404 });
  try {
    await logoutTelegramUser(acct);
  } catch (e) {
    // Nothing was signed out or removed: the page says so and keeps the account shown.
    const status = e instanceof TelegramBusyError ? 503 : 502;
    return Response.json({ error: (e as Error).message || "Couldn't sign out. Try again." }, { status });
  }
  return Response.json({ ok: true });
}
