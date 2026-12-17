import { changePassword, getCurrentUser, startSession } from "@/lib/auth";
import { getUser } from "@/lib/store";
import { tr, type Entry } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { common } from "@/lib/i18n/common";
import { settings } from "@/lib/i18n/settings";

/** changePassword() (lib/auth.ts) answers in English: its messages, translated. Anything else passes through. */
const LIB_ERRORS: Readonly<Record<string, Entry>> = {
  [settings.srv_currentPasswordWrong.en]: settings.srv_currentPasswordWrong,
  [settings.srv_passwordTooShort.en]: settings.srv_passwordTooShort,
  [settings.srv_passwordTooLong.en]: settings.srv_passwordTooLong,
};

export async function POST(req: Request) {
  const lang = await getLang();
  const me = await getCurrentUser();
  if (!me) return Response.json({ error: tr(lang, common.notSignedIn) }, { status: 401 });
  const { current, next } = (await req.json().catch(() => ({}))) as { current?: string; next?: string };
  const err = await changePassword(me.id, current ?? "", next ?? "");
  if (err) return Response.json({ error: LIB_ERRORS[err] ? tr(lang, LIB_ERRORS[err]) : err }, { status: 400 });
  await startSession((await getUser(me.id))!); // new cookie for this device; other devices are signed out
  return Response.json({ ok: true });
}
