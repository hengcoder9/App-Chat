import { requireActiveUser } from "@/lib/billing";
import { connectedAccounts, TelegramBusyError, telegramOwner, telegramProfile } from "@/lib/platforms/telegram-user";
import { tr } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { settings } from "@/lib/i18n/settings";

export const dynamic = "force-dynamic";
// Waits up to 15 s for the account, connects (≤20 s), reads (≤35 s) and disconnects (≤8 s).
export const maxDuration = 120;

/**
 * Reads name, bio and photo from the connected Telegram account, so the profile form can be
 * filled from it. Nothing is saved here. Only from an account this user connected (admins: also one
 * connected before owners were recorded).
 */
export async function GET() {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  // The first connected account this user connected (or, for admins, one connected before owners were recorded).
  const accts = await connectedAccounts();
  const owners = await Promise.all(accts.map((a) => telegramOwner(a)));
  const acct = accts.find((_, i) => owners[i] === auth.id) ?? (auth.role === "admin" ? accts.find((_, i) => !owners[i]) : undefined);
  if (!acct) return Response.json({ error: tr(lang, settings.srv_connectTelegramFirst) }, { status: 409 });
  try {
    const p = await telegramProfile(acct);
    if (!p) return Response.json({ error: tr(lang, settings.srv_connectTelegramFirst) }, { status: 409 });
    return Response.json({
      name: p.name,
      username: p.username,
      bio: p.bio,
      photo: p.photo ? `data:image/jpeg;base64,${p.photo.toString("base64")}` : null,
    });
  } catch (e) {
    if (e instanceof TelegramBusyError) return Response.json({ error: e.message }, { status: 503 });
    console.error("[profile] reading Telegram profile failed:", e);
    return Response.json({ error: tr(lang, settings.srv_tgProfileFailed) }, { status: 502 });
  }
}
