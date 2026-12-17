import { checkPassword, clearAttempts, countAttempt, getCurrentUser, roleOf, toSessionUser } from "@/lib/auth";
import { BIO_MAX, EMAIL_RE, NAME_MAX, cleanText, parseAvatar } from "@/lib/profile";
import { findUserByEmail, getUser, putUser } from "@/lib/store";
import { tr } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { common } from "@/lib/i18n/common";
import { settings } from "@/lib/i18n/settings";

export const dynamic = "force-dynamic";

const bad = (error: string, status = 400) => Response.json({ error }, { status });

/** Your own profile. */
export async function GET() {
  const me = await getCurrentUser();
  if (!me) return bad(tr(await getLang(), common.notSignedIn), 401);
  return Response.json({ user: me });
}

/**
 * Edit your own profile.
 * Body: { name?, email?, bio?, avatar?: data URL | null, currentPassword? }.
 * Changing the email (your sign-in name) needs your current password.
 */
export async function PATCH(req: Request) {
  const lang = await getLang();
  const me = await getCurrentUser();
  if (!me) return bad(tr(lang, common.notSignedIn), 401);
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return bad(tr(lang, settings.srv_sendProfileJson));
  // Look the user up only after the body has arrived: if they were deleted meanwhile,
  // writing back an object read earlier would bring the account back.
  const user = await getUser(me.id);
  if (!user) return bad(tr(lang, common.notSignedIn), 401);

  // Validate everything first, then apply, so a bad field doesn't half-save the profile.
  const next = { ...user };

  if (b.name !== undefined) {
    const name = cleanText(b.name, NAME_MAX);
    if (!name) return bad(tr(lang, settings.srv_enterName));
    next.name = name;
  }

  if (b.bio !== undefined) {
    const bio = cleanText(b.bio, BIO_MAX);
    if (bio === null) return bad(tr(lang, settings.srv_aboutMustBeText));
    next.bio = bio || undefined;
  }

  if (b.email !== undefined) {
    if (typeof b.email !== "string") return bad(tr(lang, settings.srv_enterValidEmail));
    const email = b.email.trim().toLowerCase();
    if (email !== user.email) {
      if (!EMAIL_RE.test(email) || email.length > 200) return bad(tr(lang, settings.srv_enterValidEmail));
      const keys = [`email:${user.email}`];
      if (typeof b.currentPassword !== "string" || !b.currentPassword) return bad(tr(lang, settings.srv_passwordToChangeEmail));
      // Shares the sign-in limit; counted atomically before checking.
      if (await countAttempt(keys)) return bad(tr(lang, settings.srv_tooManyAttempts), 429);
      if (!checkPassword(b.currentPassword, user.passwordHash)) return bad(tr(lang, settings.srv_currentPasswordWrong));
      await clearAttempts(keys);
      const taken = await findUserByEmail(email);
      if (taken && taken.id !== user.id) return bad(tr(lang, settings.srv_emailTaken), 409);
      next.email = email;
    }
  }

  if (b.avatar === null) {
    next.avatar = undefined;
  } else if (b.avatar !== undefined) {
    const avatar = parseAvatar(b.avatar, Date.now(), lang);
    if (typeof avatar === "string") return bad(avatar);
    next.avatar = avatar;
  }

  if (!next.role) next.role = roleOf(user); // pin the inferred role
  Object.assign(user, next);
  await putUser(user);
  return Response.json({ user: toSessionUser(user) });
}
