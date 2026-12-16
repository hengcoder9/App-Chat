import { changePassword, getCurrentUser, startSession } from "@/lib/auth";
import { getUser } from "@/lib/store";

export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const { current, next } = (await req.json().catch(() => ({}))) as { current?: string; next?: string };
  const err = await changePassword(me.id, current ?? "", next ?? "");
  if (err) return Response.json({ error: err }, { status: 400 });
  await startSession((await getUser(me.id))!); // new cookie for this device; other devices are signed out
  return Response.json({ ok: true });
}
