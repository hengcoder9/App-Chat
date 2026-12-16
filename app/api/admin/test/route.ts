import { requireAdmin } from "@/lib/auth";
import { testConnection, type TestTarget } from "@/lib/admin-tests";

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const { target } = (await req.json().catch(() => ({}))) as { target?: TestTarget };
  if (!target || !["telegram-account", "telegram-bot", "facebook"].includes(target)) return Response.json({ error: "Unknown target" }, { status: 400 });
  return Response.json(await testConnection(target));
}
