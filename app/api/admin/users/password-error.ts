import { admin } from "@/lib/i18n/admin";
import { tr, type Lang } from "@/lib/i18n";

/**
 * validatePassword()'s complaint (lib/auth, English) in the admin's language: the same rules, so the
 * text matches what was wrong. Anything else it might say one day is passed on as it is.
 */
export function passwordError(p: unknown, english: string, lang: Lang): string {
  if (typeof p !== "string" || p.length < 8) return tr(lang, admin.srv_passwordShort);
  if (p.length > 200) return tr(lang, admin.srv_passwordLong);
  return english;
}
