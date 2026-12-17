import { redirect } from "next/navigation";
import Inbox from "@/components/Inbox";
import { getCurrentUser } from "@/lib/auth";
import { billingInfo } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // A member whose trial or plan has ended gets the plans instead of the chats (Inbox decides from this).
  return <Inbox user={user} billing={await billingInfo(user)} />;
}
