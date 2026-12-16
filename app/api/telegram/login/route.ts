import { requireAdmin } from "@/lib/auth";
import { beginLogin, cancelLogin, loginState, submitLogin } from "@/lib/platforms/telegram-user";

export const dynamic = "force-dynamic";

/** Current sign-in step (QR image, waiting for code / password, done, error). */
export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  return Response.json(loginState());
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
    if (body.action === "start") await beginLogin(body.method === "phone" ? "phone" : "qr", body.phone, auth.id);
    else if (body.action === "code" || body.action === "password") {
      if (typeof body.value !== "string" || !body.value.trim()) throw new Error(body.action === "code" ? "Enter the code." : "Enter your password.");
      submitLogin(body.action, body.value);
    } else if (body.action === "cancel") await cancelLogin();
    else throw new Error("Unknown action");
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  return Response.json(loginState());
}
