import { requireAdmin } from "@/lib/auth";
import { connectedAccounts, TelegramBusyError, telegramOwner, telegramProfile } from "@/lib/platforms/telegram-user";

export const dynamic = "force-dynamic";
// Waits up to 15 s for the account, connects (≤20 s), reads (≤35 s) and disconnects (≤8 s).
export const maxDuration = 120;

/**
 * Reads name, bio and photo from the connected Telegram account, so the profile form can be
 * filled from it. Nothing is saved here. Only for the admin who connected the account
 * (or any admin, for connections made before that was recorded).
 */
export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  // The first connected account this admin connected (or one connected before owners were recorded).
  const accts = await connectedAccounts();
  const owners = await Promise.all(accts.map((a) => telegramOwner(a)));
  const acct = accts.find((_, i) => owners[i] === auth.id) ?? accts.find((_, i) => !owners[i]);
  if (!acct) {
    if (accts.length) return Response.json({ error: "The connected Telegram accounts belong to other admins." }, { status: 403 });
    return Response.json({ error: "Connect your Telegram account first (Settings → Telegram account)." }, { status: 409 });
  }
  try {
    const p = await telegramProfile(acct);
    if (!p) return Response.json({ error: "Connect your Telegram account first (Settings → Telegram account)." }, { status: 409 });
    return Response.json({
      name: p.name,
      username: p.username,
      bio: p.bio,
      photo: p.photo ? `data:image/jpeg;base64,${p.photo.toString("base64")}` : null,
    });
  } catch (e) {
    if (e instanceof TelegramBusyError) return Response.json({ error: e.message }, { status: 503 });
    console.error("[profile] reading Telegram profile failed:", e);
    return Response.json({ error: "Couldn't read your Telegram profile. Try again." }, { status: 502 });
  }
}
