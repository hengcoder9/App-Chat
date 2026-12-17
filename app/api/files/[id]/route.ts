import { requireActiveUser } from "@/lib/billing";
import { serveStored } from "@/lib/files";
import { canSee, legacyFilesOwner } from "@/lib/ownership";
import { getConversation } from "@/lib/store";
import { findUpload } from "@/lib/uploads";

/**
 * A file sent from the inbox: for the person who sent it and whoever can see its chat. Files sent before
 * that was recorded: admins, and the first admin who got all older chats (see lib/ownership.ts).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const f = await findUpload((await ctx.params).id);
  if (!f || !(await mayOpen(auth, f))) return new Response("Not found", { status: 404 });
  return serveStored(req, f.key, f.mime, f.name);
}

async function mayOpen(user: { id: string; role: "admin" | "member" }, f: { conversationId?: string; by?: string }) {
  if (user.role === "admin" || (f.by && f.by === user.id)) return true;
  // Sent before uploads recorded their chat: they're from the chats the backfill gave the first admin.
  if (!f.conversationId) return Boolean(!f.by && user.id === (await legacyFilesOwner()));
  const conv = await getConversation(f.conversationId);
  return Boolean(conv && (await canSee(user, conv)));
}
