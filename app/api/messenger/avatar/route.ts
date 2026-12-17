import { requireActiveUser } from "@/lib/billing";
import { messengerAvatar, validFbId } from "@/lib/fb-avatars";
import { canSee } from "@/lib/ownership";
import { listPages, profilePicture } from "@/lib/platforms/messenger";
import { getConversation } from "@/lib/store";

// One Graph lookup (10 s cap) and one image download (10 s cap) at most.
export const maxDuration = 30;

const NONE = { "cache-control": "private, max-age=600" };

/** A Messenger contact's photo (for those who can see the chat). ?page=<Page id>&id=<person's page-scoped id>. */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const page = url.searchParams.get("page");
  const id = url.searchParams.get("id");
  if (!validFbId(page) || !validFbId(id)) return Response.json({ error: "Bad photo address" }, { status: 400 });
  // Only for a chat we have, through the Page it belongs to (with that Page's token): a made-up pair
  // can't make us query Facebook, or mark a real contact's photo as missing.
  const [pages, conv] = await Promise.all([listPages(), getConversation(`messenger:${id}`)]);
  if (!pages.some((p) => p.id === page) || conv?.accountId !== page) return new Response(null, { status: 404, headers: NONE });
  if (!conv || !(await canSee(auth, conv))) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const res = await messengerAvatar(req, id, () => profilePicture(id, page));
  if (res === "none") return new Response(null, { status: 404, headers: NONE });
  if (res === "retry") return new Response(null, { status: 503, headers: { "cache-control": "no-store", "retry-after": "120" } });
  return res;
}
