import { requireUser } from "@/lib/auth";
import { loadHistory } from "@/lib/platforms/telegram-user";
import { sendToConversation } from "@/lib/send";
import { getConversation, listMessages } from "@/lib/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);
  const conv = getConversation(id);
  if (!conv) return Response.json({ error: "Not found" }, { status: 404 });
  if (conv.platform === "telegram" && conv.source === "user") {
    await loadHistory(conv).catch((e) => console.error("[telegram account] history:", (e as Error).message));
  }
  return Response.json(listMessages(id));
}

export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);
  const { text } = (await req.json().catch(() => ({}))) as { text?: string };
  const body = text?.trim();
  if (!body) return Response.json({ error: "Message is empty" }, { status: 400 });
  if (body.length > 4000) return Response.json({ error: "Message is too long (4000 max)" }, { status: 400 });
  try {
    return Response.json(await sendToConversation(id, body));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 404 });
  }
}
