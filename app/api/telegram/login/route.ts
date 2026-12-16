import { requireUser } from "@/lib/auth";
import { forgetOwners } from "@/lib/ownership";
import { beginLogin, cancelLogin, loginState, submitLogin } from "@/lib/platforms/telegram-user";
import type { TelegramLoginState } from "@/lib/types";

export const dynamic = "force-dynamic";
// One step: connect (≤20 s) + the step (≤30 s, e.g. a QR scan for an account on another data center)
// + disconnect (≤8 s) + a few store calls. The first sync after signing in runs from the next inbox poll.
export const maxDuration = 120;

/*
 * Anyone signed in can connect their own Telegram accounts; each person's sign-in is separate, and the
 * account becomes theirs (lib/ownership.ts).
 */

/** Done: the new account's owner must show at once on this instance. */
function answer(s: TelegramLoginState) {
  if (s.step === "done") forgetOwners();
  return Response.json(s);
}

/** This user's current sign-in step (QR image, waiting for code / password, done, error). Also notices a scanned QR code. */
export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  return answer(await loginState(auth.id));
}

type Body =
  | { action: "start"; method: "qr" | "phone"; phone?: string }
  | { action: "code" | "password"; value: string }
  | { action: "cancel" };

export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Body;
  try {
    if (body.action === "start") return Response.json(await beginLogin(body.method === "phone" ? "phone" : "qr", body.phone, auth.id));
    if (body.action === "code" || body.action === "password") {
      if (typeof body.value !== "string" || !body.value.trim()) throw new Error(body.action === "code" ? "Enter the code." : "Enter your password.");
      return answer(await submitLogin(auth.id, body.action, body.value));
    }
    if (body.action === "cancel") return Response.json(await cancelLogin(auth.id));
    throw new Error("Unknown action");
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
