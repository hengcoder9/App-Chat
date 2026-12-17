import { avatarUrlOf, createUser, migrateRoles, requireAdmin, roleOf, validatePassword } from "@/lib/auth";
import { accessOfUsers, startTrial } from "@/lib/billing";
import { ownerMaps } from "@/lib/ownership";
import { findUserByEmail, listUsers } from "@/lib/store";
import { admin } from "@/lib/i18n/admin";
import { getLang } from "@/lib/i18n/server-lang";
import { tr } from "@/lib/i18n";
import { passwordError } from "./password-error";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  let users = await listUsers();
  if (users.some((u) => !u.role)) {
    await migrateRoles();
    users = await listUsers();
  }
  // How many Telegram accounts and Facebook Pages each person connected (they see only those chats).
  // Each member's plan (members from before billing get their trial now, once).
  const [maps, access] = await Promise.all([ownerMaps(), accessOfUsers(users)]);
  const count = (m: Record<string, string>, id: string) => Object.values(m).filter((o) => o === id).length;
  return Response.json(
    users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: roleOf(u),
      avatarUrl: avatarUrlOf(u),
      createdAt: u.createdAt,
      you: u.id === auth.id,
      telegramAccounts: count(maps.tg, u.id),
      pages: count(maps.pages, u.id),
      access: access.get(u.id),
    })),
  );
}

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  const b = (await req.json().catch(() => ({}))) as { name?: string; email?: string; password?: string; role?: string };
  const email = b.email?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: tr(lang, admin.srv_validEmail) }, { status: 400 });
  if (await findUserByEmail(email)) return Response.json({ error: tr(lang, admin.srv_emailTaken) }, { status: 409 });
  const bad = validatePassword(b.password);
  if (bad) return Response.json({ error: passwordError(b.password, bad, lang) }, { status: 400 });
  const u = await createUser({ email, name: b.name ?? "", password: b.password!, role: b.role === "admin" ? "admin" : "member" });
  // A new member's free trial runs from now.
  await startTrial(u);
  return Response.json({ id: u.id });
}
