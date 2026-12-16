import { requireAdmin } from "@/lib/auth";
import { beginLogin, cancelLogin, loginState, submitLogin } from "@/lib/platforms/telegram-user";

export const dynamic = "force-dynamic";
// One step: connect (≤20 s) + the step (≤30 s, e.g. a QR scan for an account on another data center)
// + disconnect (≤8 s) + a few store calls. The first sync after signing in runs from the next inbox poll.
export const maxDuration = 120;

/** Current sign-in step (QR image, waiting for code / password, done, error). Also notices a scanned QR code. */
export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  return Response.json(await loginState());
}

type Body =
  | { action: "start"; method: "qr" | "phone"; phone?: string }
  | { action: "code" | "password"; value: string }
  | { action: "cancel" };

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Body;
  try {
    if (body.action === "start") return Response.json(await beginLogin(body.method === "phone" ? "phone" : "qr", body.phone, auth.id));
    if (body.action === "code" || body.action === "password") {
      if (typeof body.value !== "string" || !body.value.trim()) throw new Error(body.action === "code" ? "Enter the code." : "Enter your password.");
      return Response.json(await submitLogin(body.action, body.value));
    }
    if (body.action === "cancel") return Response.json(await cancelLogin());
    throw new Error("Unknown action");
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
