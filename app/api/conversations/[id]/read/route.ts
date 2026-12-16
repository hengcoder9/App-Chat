import { requireUser } from "@/lib/auth";
import { markRead } from "@/lib/send";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const conv = await markRead(decodeURIComponent((await ctx.params).id));
  return conv ? Response.json(conv) : Response.json({ error: "Not found" }, { status: 404 });
}
