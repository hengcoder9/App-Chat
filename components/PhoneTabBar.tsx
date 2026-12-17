"use client";

import { Icon, paths } from "./icons";
import { UserAvatar } from "./UserAvatar";
import { useT } from "./LanguageProvider";
import { common } from "@/lib/i18n/common";
import { inbox } from "@/lib/i18n/inbox";

type Tab = "chats" | "dashboard" | "admin" | "settings" | "plan";

/**
 * The phone bottom menu for the pages besides the inbox (Dashboard, Admin), styled like the inbox's own.
 * Phones only (sm:hidden): bigger screens have the side rail and back buttons. Fixed to the bottom, so the
 * page puts PhoneTabBarSpace at its end to keep its last content above it.
 */
export function PhoneTabBar({
  active,
  isAdmin,
  user,
  onChats,
  onSettings,
  onPlan,
}: {
  active: Tab;
  isAdmin: boolean;
  user: { name: string; avatarUrl?: string | null };
  onChats?: () => void;
  /** Open these in place instead of following the link (the inbox and the plans screen). */
  onSettings?: () => void;
  onPlan?: () => void;
}) {
  const t = useT();
  return (
    <nav className="pb-bar fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t border-line/70 bg-surface/85 px-3 pt-2 backdrop-blur-xl backdrop-saturate-150 sm:hidden">
      {/* In the Settings panel (on top of the inbox), Chats just closes the panel instead of reloading. */}
      <Item label={t(inbox.navChats)} href="/" onClick={onChats} active={active === "chats"}>
        <Icon d={paths.inbox} className="size-6" />
      </Item>
      <Item label={t(inbox.navDashboard)} href="/dashboard" active={active === "dashboard"}>
        <Icon d={paths.chart} className="size-6" />
      </Item>
      {isAdmin ? (
        <Item label={t(inbox.navAdmin)} href="/admin" active={active === "admin"}>
          <Icon d={paths.shield} className="size-6" />
        </Item>
      ) : (
        // Members: their plan (the inbox opens the Plan panel for ?plans=1).
        <Item label={t(inbox.navPlan)} href="/?plans=1" onClick={onPlan} active={active === "plan"}>
          <Icon d={paths.card} className="size-6" />
        </Item>
      )}
      {/* The inbox opens its Settings panel for ?settings=1. */}
      <Item label={t(common.settings)} href="/?settings=1" onClick={onSettings} active={active === "settings"}>
        <UserAvatar name={user.name} src={user.avatarUrl} className="size-6 text-[10px]" />
      </Item>
    </nav>
  );
}

/** Room at the end of the page for the fixed bar (phones only). */
export function PhoneTabBarSpace() {
  return <div aria-hidden className="h-[calc(76px+env(safe-area-inset-bottom,0px))] sm:hidden" />;
}

function Item({ label, href, onClick, active, children }: { label: string; href: string; onClick?: () => void; active?: boolean; children: React.ReactNode }) {
  const cls = `group flex min-h-[58px] flex-1 flex-col items-center justify-center gap-1 rounded-2xl ${active ? "text-ink" : "text-muted"}`;
  const body = (
    <>
      {/* The current page sits on a soft pill. */}
      <span className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors duration-200 ${active ? "bg-messenger/12 text-messenger" : "group-active:bg-paper"}`}>{children}</span>
      <span className={`text-[11px] tracking-tight ${active ? "font-semibold text-ink" : "font-medium"}`}>{label}</span>
    </>
  );
  // The current page's own item does nothing (it's already open).
  if (active) return <span aria-current="page" className={cls}>{body}</span>;
  return onClick ? (
    <button type="button" onClick={onClick} className={cls}>{body}</button>
  ) : (
    <a href={href} className={cls}>{body}</a>
  );
}
