import { hashPassword, requireAdmin, roleOf, validatePassword } from "@/lib/auth";
import { deleteUser, getUser, listUsers, putUser } from "@/lib/store";

type Ctx = { params: Promise<{ id: string }> };

const adminCount = async () => (await listUsers()).filter((u) => roleOf(u) === "admin").length;

/** Body: { name?, role?, password? }. A new password signs that person out everywhere. */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const user = await getUser((await ctx.params).id);
  if (!user) return Response.json({ error: "Not found" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { name?: string; role?: string; password?: string };

  if (b.role !== undefined) {
    if (b.role !== "admin" && b.role !== "member") return Response.json({ error: "Role must be admin or member." }, { status: 400 });
    if (b.role === "member" && roleOf(user) === "admin" && (await adminCount()) <= 1) return Response.json({ error: "There must be at least one admin." }, { status: 400 });
    user.role = b.role;
  } else if (!user.role) {
    user.role = roleOf(user); // pin the inferred role
  }
  if (b.name !== undefined) user.name = b.name.trim().slice(0, 100) || user.name;
  if (b.password !== undefined) {
    const bad = validatePassword(b.password);
    if (bad) return Response.json({ error: bad }, { status: 400 });
    user.passwordHash = hashPassword(b.password);
    user.sessionVersion++;
  }
  await putUser(user);
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const user = await getUser((await ctx.params).id);
  if (!user) return Response.json({ error: "Not found" }, { status: 404 });
  if (user.id === auth.id) return Response.json({ error: "You can't delete your own account." }, { status: 400 });
  if (roleOf(user) === "admin" && (await adminCount()) <= 1) return Response.json({ error: "There must be at least one admin." }, { status: 400 });
  await deleteUser(user.id);
  return Response.json({ ok: true });
}
