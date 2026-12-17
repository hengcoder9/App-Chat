import { requireActiveUser } from "@/lib/billing";
import { forgetOwners } from "@/lib/ownership";
import { beginLogin, cancelLogin, loginState, submitLogin } from "@/lib/platforms/telegram-user";
import type { TelegramLoginState } from "@/lib/types";
import { tr, type Lang } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { trPlatform } from "@/lib/i18n/platform";
import { settings } from "@/lib/i18n/settings";

export const dynamic = "force-dynamic";
// One step: connect (≤20 s) + the step (≤30 s, e.g. a QR scan for an account on another data center)
// + disconnect (≤8 s) + a few store calls. The first sync after signing in runs from the next inbox poll.
export const maxDuration = 120;

/*
 * Anyone signed in can connect their own Telegram accounts; each person's sign-in is separate, and the
 * account becomes theirs (lib/ownership.ts).
 */

/** Done: the new account's owner must show at once on this instance. The stored error (English) is shown in the reader's language. */
function answer(s: TelegramLoginState, lang: Lang) {
  if (s.step === "done") forgetOwners();
  return Response.json(s.error ? { ...s, error: trPlatform(lang, s.error) } : s);
}

/** This user's current sign-in step (QR image, waiting for code / password, done, error). Also notices a scanned QR code. */
export async function GET() {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  return answer(await loginState(auth.id), await getLang());
}

type Body =
  | { action: "start"; method: "qr" | "phone"; phone?: string }
  | { action: "code" | "password"; value: string }
  | { action: "cancel" };

export async function POST(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Body;
  const lang = await getLang();
  try {
    if (body.action === "start") return answer(await beginLogin(body.method === "phone" ? "phone" : "qr", body.phone, auth.id), lang);
    if (body.action === "code" || body.action === "password") {
      if (typeof body.value !== "string" || !body.value.trim()) throw new Error(tr(lang, body.action === "code" ? settings.srv_enterCode : settings.srv_enterPassword));
      return answer(await submitLogin(auth.id, body.action, body.value), lang);
    }
    if (body.action === "cancel") return answer(await cancelLogin(auth.id), lang);
    throw new Error("Unknown action");
  } catch (e) {
    return Response.json({ error: trPlatform(lang, (e as Error).message) }, { status: 400 });
  }
}
