import { redirect } from "next/navigation";
import AdminPanel from "@/components/AdminPanel";
import { PhoneTabBar, PhoneTabBarSpace } from "@/components/PhoneTabBar";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Chating" };

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (me.role !== "admin") redirect("/");
  return (
    <>
      <AdminPanel me={me} />
      <PhoneTabBarSpace />
      <PhoneTabBar active="admin" isAdmin user={me} />
    </>
  );
}
