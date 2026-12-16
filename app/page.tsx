import { redirect } from "next/navigation";
import Inbox from "@/components/Inbox";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <Inbox user={user} />;
}
