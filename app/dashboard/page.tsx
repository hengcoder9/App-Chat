import { redirect } from "next/navigation";
import Dashboard from "@/components/Dashboard";
import { PhoneTabBar, PhoneTabBarSpace } from "@/components/PhoneTabBar";
import { SideRail } from "@/components/SideRail";
import { LockedPage } from "@/components/LockedPage";
import { getCurrentUser } from "@/lib/auth";
import { billingInfo } from "@/lib/billing";
import { trs } from "@/lib/i18n/server-lang";
import { dashboard } from "@/lib/i18n/dashboard";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: await trs(dashboard.metaTitle) };
}

export default async function DashboardPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  // A member whose trial or plan has ended: the plans instead (no stats are fetched; the API answers 402 anyway).
  const billing = await billingInfo(me);
  if (!billing.access.active) return <LockedPage user={me} info={billing} />;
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
