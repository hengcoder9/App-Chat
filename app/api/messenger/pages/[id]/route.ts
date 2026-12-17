import { requireUser } from "@/lib/auth";
import { forgetOwners, ownsPage } from "@/lib/ownership";
import { checkPage, disconnectPage } from "@/lib/platforms/messenger";
import { getLang, trs } from "@/lib/i18n/server-lang";
import { trPlatform } from "@/lib/i18n/platform";
import { settings } from "@/lib/i18n/settings";

// A couple of Graph API calls.
export const maxDuration = 30;

const NOT_CONNECTED = async () => Response.json({ error: await trs(settings.srv_pageNotConnected) }, { status: 404 });

/**
 * Checks a connected Page (token still accepted, subscribed to the webhook) and subscribes it again if needed.
 * Here and below: only the Page's owner or an admin; to anyone else it isn't connected.
 * Allowed while a member's plan has ended: it only repairs a Page they already have (so it keeps receiving
 * messages) and returns the Page's details, no chats.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = (await ctx.params).id;
  if (!(await ownsPage(auth, id))) return NOT_CONNECTED();
  const page = await checkPage(id);
  if (!page) return NOT_CONNECTED();
  const lang = await getLang();
  return Response.json({ ...page, tokenError: trPlatform(lang, page.tokenError), subscribeError: trPlatform(lang, page.subscribeError) });
}

/** Disconnects a Facebook Page and removes its chats from the inbox. Allowed while a member's plan has ended (it only removes). */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = (await ctx.params).id;
  if (!(await ownsPage(auth, id))) return NOT_CONNECTED();
  await disconnectPage(id);
  forgetOwners();
  return Response.json({ ok: true });
}
