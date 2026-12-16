import { redirect } from "next/navigation";
import Dashboard from "@/components/Dashboard";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · Chating" };

export default async function DashboardPage() {
  if (!(await getCurrentUser())) redirect("/login");
  return <Dashboard />;
}
