import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AdminPanel from "@/components/AdminPanel";
import { PhoneTabBar, PhoneTabBarSpace } from "@/components/PhoneTabBar";
import { SideRail } from "@/components/SideRail";
import { getCurrentUser } from "@/lib/auth";
import { admin } from "@/lib/i18n/admin";
import { trs } from "@/lib/i18n/server-lang";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: await trs(admin.metaTitle) };
}

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (me.role !== "admin") redirect("/");
  return (
    <>
      {/* Wider screens: the same left menu as the inbox. Phones: the bottom bar below. */}
      <div className="sm:flex">
        <SideRail active="admin" isAdmin={true} user={me} />
        <div className="min-w-0 flex-1">
          <AdminPanel me={me} />
          <PhoneTabBarSpace />
        </div>
      </div>
      <PhoneTabBar active="admin" isAdmin user={me} />
    </>
  );
}
