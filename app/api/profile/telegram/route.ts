import { requireAdmin } from "@/lib/auth";
import { telegramOwner, telegramProfile } from "@/lib/platforms/telegram-user";

export const dynamic = "force-dynamic";

/**
 * Reads name, bio and photo from the connected Telegram account, so the profile form can be
 * filled from it. Nothing is saved here. Only for the admin who connected the account
 * (or any admin, for connections made before that was recorded).
 */
export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const owner = telegramOwner();
  if (owner && owner !== auth.id) return Response.json({ error: "The connected Telegram account belongs to another admin." }, { status: 403 });
  try {
    const p = await telegramProfile();
    if (!p) return Response.json({ error: "Connect your Telegram account first (Settings → Telegram account)." }, { status: 409 });
    return Response.json({
      name: p.name,
      username: p.username,
      bio: p.bio,
      photo: p.photo ? `data:image/jpeg;base64,${p.photo.toString("base64")}` : null,
    });
  } catch (e) {
    console.error("[profile] reading Telegram profile failed:", e);
    return Response.json({ error: "Couldn't read your Telegram profile. Try again." }, { status: 502 });
  }
}
