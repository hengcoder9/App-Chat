import { redirect } from "next/navigation";
import Dashboard from "@/components/Dashboard";
import { PhoneTabBar, PhoneTabBarSpace } from "@/components/PhoneTabBar";
import { SideRail } from "@/components/SideRail";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · Chating" };

export default async function DashboardPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  return (
    <>
      {/* Wider screens: the same left menu as the inbox. Phones: the bottom bar below. */}
      <div className="sm:flex">
        <SideRail active="dashboard" isAdmin={me.role === "admin"} user={me} />
        <div className="min-w-0 flex-1">
          <Dashboard />
          <PhoneTabBarSpace />
        </div>
      </div>
      <PhoneTabBar active="dashboard" isAdmin={me.role === "admin"} user={me} />
    </>
  );
}
