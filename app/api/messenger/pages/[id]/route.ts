import { requireAdmin } from "@/lib/auth";
import { checkPage, disconnectPage } from "@/lib/platforms/messenger";

// A couple of Graph API calls.
export const maxDuration = 30;

/** Checks a connected Page (token still accepted, subscribed to the webhook) and subscribes it again if needed. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const page = await checkPage((await ctx.params).id);
  if (!page) return Response.json({ error: "That Page isn't connected." }, { status: 404 });
  return Response.json(page);
}

/** Disconnects a Facebook Page and removes its chats from the inbox. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  await disconnectPage((await ctx.params).id);
  return Response.json({ ok: true });
}
