import { requireActiveUser } from "@/lib/billing";
import { seedDemo } from "@/lib/demo";
import { visibleTo } from "@/lib/ownership";
import { listConversations } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  await seedDemo();
  const all = await listConversations();
  const visible = await visibleTo(auth, all);
  return Response.json(all.filter(visible));
}
