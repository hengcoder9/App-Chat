import { requireUser } from "@/lib/auth";
import { seedDemo } from "@/lib/demo";
import { listConversations } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  await seedDemo();
  return Response.json(await listConversations());
}
