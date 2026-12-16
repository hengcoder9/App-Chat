import { redirect } from "next/navigation";
import Dashboard from "@/components/Dashboard";
import { PhoneTabBar, PhoneTabBarSpace } from "@/components/PhoneTabBar";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · Chating" };

export default async function DashboardPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  return (
    <>
      <Dashboard />
      <PhoneTabBarSpace />
      <PhoneTabBar active="dashboard" isAdmin={me.role === "admin"} user={me} />
    </>
  );
}
