import { requireUser } from "@/lib/auth";
import { forgetOwners, ownsTelegramAccount } from "@/lib/ownership";
import { listAccounts, logoutTelegramUser, TelegramBusyError } from "@/lib/platforms/telegram-user";
import { parseAccount } from "@/lib/tg-accounts";
import { getLang, trs } from "@/lib/i18n/server-lang";
import { trPlatform } from "@/lib/i18n/platform";
import { settings } from "@/lib/i18n/settings";

// Waits up to 25 s for the account, connects (≤20 s), signs out (≤10 s), disconnects (≤8 s), then removes the chats.
export const maxDuration = 120;

/**
 * Signs this app out of one Telegram account (?id=<account>, default "main") and removes its chats from the inbox.
 * Only its owner or an admin; to anyone else it doesn't exist. Allowed while a member's plan has ended (it only removes).
 */
export async function DELETE(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const acct = parseAccount(new URL(req.url).searchParams.get("id"));
  if (!acct || !(await listAccounts()).includes(acct) || !(await ownsTelegramAccount(auth, acct))) {
    return Response.json({ error: await trs(settings.srv_noSuchTgAccount) }, { status: 404 });
  }
  try {
    await logoutTelegramUser(acct);
  } catch (e) {
    // Nothing was signed out or removed: the page says so and keeps the account shown.
    const status = e instanceof TelegramBusyError ? 503 : 502;
    return Response.json({ error: trPlatform(await getLang(), (e as Error).message) || (await trs(settings.srv_tgSignOutFailed)) }, { status });
  }
  forgetOwners();
  return Response.json({ ok: true });
}
