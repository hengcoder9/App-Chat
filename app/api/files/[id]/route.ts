import { requireUser } from "@/lib/auth";
import { serveStored } from "@/lib/files";
import { findUpload } from "@/lib/uploads";

/** A file sent from the inbox (signed-in users only). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const f = await findUpload((await ctx.params).id);
  if (!f) return new Response("Not found", { status: 404 });
  return serveStored(req, f.key, f.mime, f.name);
}
