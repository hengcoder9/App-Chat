"use client";

import { useRouter } from "next/navigation";
import type { BillingInfo, SessionUser } from "@/lib/types";
import { LockedView } from "./LockedView";

/** The plans in place of a page (the dashboard) for a member whose plan has ended; paying shows the page. */
export function LockedPage({ user, info }: { user: SessionUser; info: BillingInfo }) {
  const router = useRouter();
  return <LockedView user={user} info={info} onUnlocked={() => router.refresh()} />;
}
