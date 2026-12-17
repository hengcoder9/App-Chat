import { requireAdmin } from "@/lib/auth";
import { testConnection, type TestTarget } from "@/lib/admin-tests";
import { admin } from "@/lib/i18n/admin";
import { getLang } from "@/lib/i18n/server-lang";
import { tr } from "@/lib/i18n";

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  const { target } = (await req.json().catch(() => ({}))) as { target?: TestTarget };
  if (!target || !["telegram-account", "telegram-bot", "facebook"].includes(target)) return Response.json({ error: tr(lang, admin.srv_unknownTarget) }, { status: 400 });
  return Response.json(await testConnection(target, lang));
}
