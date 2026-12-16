import { requireUser } from "@/lib/auth";
import { findUpload, serveFile } from "@/lib/uploads";

/** A file sent from the inbox (signed-in users only). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const f = await findUpload((await ctx.params).id);
  if (!f) return new Response("Not found", { status: 404 });
  return serveFile(req, f.file, f.mime, f.name);
}
