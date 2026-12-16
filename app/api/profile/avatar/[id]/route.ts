import { requireUser } from "@/lib/auth";
import { getUser } from "@/lib/store";

/** A user's profile photo (signed-in users only). The URL carries ?v=, so it can be cached for long. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const avatar = (await getUser((await ctx.params).id))?.avatar;
  if (!avatar) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(Buffer.from(avatar.data, "base64")), {
    headers: {
      "content-type": avatar.type,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
