import { requireActiveUser } from "@/lib/billing";
import { canSee, notFound } from "@/lib/ownership";
import { markRead } from "@/lib/send";
import { getConversation } from "@/lib/store";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);
  const found = await getConversation(id);
  if (!found || !(await canSee(auth, found))) return notFound();
  const conv = await markRead(id);
  return conv ? Response.json(conv) : notFound();
}
