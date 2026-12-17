import { requireActiveUser } from "@/lib/billing";
import { ownsTelegramAccount } from "@/lib/ownership";
import { TelegramBusyError, telegramStickers } from "@/lib/platforms/telegram-user";
import { parseAccount } from "@/lib/tg-accounts";
import { tr } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { platform, trPlatform } from "@/lib/i18n/platform";

export const dynamic = "force-dynamic";
// A first look (or one after ~10 minutes) asks Telegram: waiting for the account's connection (~15 s), connecting,
// then up to ~40 s of requests (lib/platforms/telegram-user.ts, telegramStickers), and saving what each sticker needs.
export const maxDuration = 120;

/**
 * The composer's sticker picker for one of your Telegram accounts (only for its owner and admins): ?acct=<account>.
 * Answers { recent, faved, sets: [{ id, title, items }] }, each item { id (document id), emoji, mime, width?, height? };
 * the files are at /api/telegram/stickers/file?id=<document id>&acct=<account>.
 */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const acct = parseAccount(new URL(req.url).searchParams.get("acct"));
  if (!acct) return Response.json({ error: "Bad request" }, { status: 400 });
  if (!(await ownsTelegramAccount(auth, acct))) return Response.json({ error: "Not found" }, { status: 404 });
  try {
    return Response.json(await telegramStickers(acct), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    const lang = await getLang();
    if (e instanceof TelegramBusyError) {
      return Response.json({ error: tr(lang, platform.tgBusy) }, { status: 503, headers: { "retry-after": "5", "cache-control": "no-store" } });
    }
    console.error("[telegram account] stickers:", (e as { errorMessage?: string })?.errorMessage ?? (e as Error)?.message);
    return Response.json({ error: trPlatform(lang, (e as Error)?.message || "") || tr(lang, platform.tgBusy) }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
