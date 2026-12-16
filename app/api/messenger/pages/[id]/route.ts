import { requireAdmin } from "@/lib/auth";
import { disconnectPage } from "@/lib/platforms/messenger";

/** Disconnects a Facebook Page and removes its chats from the inbox. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  await disconnectPage((await ctx.params).id);
  return Response.json({ ok: true });
}
