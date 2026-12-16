import { requireUser } from "@/lib/auth";
import { forgetOwners, ownsPage } from "@/lib/ownership";
import { checkPage, disconnectPage } from "@/lib/platforms/messenger";

// A couple of Graph API calls.
export const maxDuration = 30;

const NOT_CONNECTED = () => Response.json({ error: "That Page isn't connected." }, { status: 404 });

/**
 * Checks a connected Page (token still accepted, subscribed to the webhook) and subscribes it again if needed.
 * Here and below: only the Page's owner or an admin; to anyone else it isn't connected.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = (await ctx.params).id;
  if (!(await ownsPage(auth, id))) return NOT_CONNECTED();
  const page = await checkPage(id);
  if (!page) return NOT_CONNECTED();
  return Response.json(page);
}

/** Disconnects a Facebook Page and removes its chats from the inbox. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = (await ctx.params).id;
  if (!(await ownsPage(auth, id))) return NOT_CONNECTED();
  await disconnectPage(id);
  forgetOwners();
  return Response.json({ ok: true });
}
