import { requireAdmin } from "@/lib/auth";
import { requireActiveUser } from "@/lib/billing";
import { clearDemo, demoEnabled, simulateIncoming } from "@/lib/demo";
import type { Platform } from "@/lib/types";

/** POST {platform}: fake an incoming message in a sample chat. DELETE: remove sample chats. */
export async function POST(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  if (!demoEnabled()) return Response.json({ error: "Demo mode is off" }, { status: 403 });
  const { platform } = (await req.json().catch(() => ({}))) as { platform?: Platform };
  const r = await simulateIncoming(platform === "messenger" ? "messenger" : "telegram");
  return r ? Response.json(r) : Response.json({ error: "No sample chats left" }, { status: 404 });
}

// Sample chats are shared by everyone, so only an admin removes them.
export async function DELETE() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  await clearDemo();
  return Response.json({ ok: true });
}
