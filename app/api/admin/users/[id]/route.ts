import { hashPassword, requireAdmin, roleOf, validatePassword } from "@/lib/auth";
import { deleteSubscription, deleteUser, getUser, listUsers, putUser } from "@/lib/store";
import { admin } from "@/lib/i18n/admin";
import { getLang } from "@/lib/i18n/server-lang";
import { tr } from "@/lib/i18n";
import { passwordError } from "../password-error";

type Ctx = { params: Promise<{ id: string }> };

const adminCount = async () => (await listUsers()).filter((u) => roleOf(u) === "admin").length;

/** Body: { name?, role?, password? }. A new password signs that person out everywhere. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  const user = await getUser((await ctx.params).id);
  if (!user) return Response.json({ error: tr(lang, admin.srv_notFound) }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { name?: string; role?: string; password?: string };

  if (b.role !== undefined) {
    if (b.role !== "admin" && b.role !== "member") return Response.json({ error: tr(lang, admin.srv_roleInvalid) }, { status: 400 });
    if (b.role === "member" && roleOf(user) === "admin" && (await adminCount()) <= 1) return Response.json({ error: tr(lang, admin.srv_lastAdmin) }, { status: 400 });
    user.role = b.role;
  } else if (!user.role) {
    user.role = roleOf(user); // pin the inferred role
  }
  if (b.name !== undefined) user.name = b.name.trim().slice(0, 100) || user.name;
  if (b.password !== undefined) {
    const bad = validatePassword(b.password);
    if (bad) return Response.json({ error: passwordError(b.password, bad, lang) }, { status: 400 });
    user.passwordHash = hashPassword(b.password);
    user.sessionVersion++;
  }
  await putUser(user);
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  const user = await getUser((await ctx.params).id);
  if (!user) return Response.json({ error: tr(lang, admin.srv_notFound) }, { status: 404 });
  if (user.id === auth.id) return Response.json({ error: tr(lang, admin.srv_cantDeleteSelf) }, { status: 400 });
  if (roleOf(user) === "admin" && (await adminCount()) <= 1) return Response.json({ error: tr(lang, admin.srv_lastAdmin) }, { status: 400 });
  await deleteUser(user.id);
  // Their payments stay listed in Admin → Billing; the plan itself goes with the account.
  await deleteSubscription(user.id).catch(() => {});
  return Response.json({ ok: true });
}
