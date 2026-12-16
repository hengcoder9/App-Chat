"use client";

import { useEffect, useState } from "react";
import type { Conversation } from "@/lib/types";
import { Icon, PlatformIcon, paths } from "./icons";
import { Logo } from "./Logo";
import { UserAvatar } from "./UserAvatar";

/*
 * The app's left menu column on wider screens (phones have a bottom bar instead), shared by the inbox,
 * Dashboard and Admin. In the inbox the chat items switch its filter in place (`onFilter`); on the other
 * pages they're links that open the inbox on that filter (/?filter=…), and Settings opens its panel.
 */

export type RailPage = "all" | "messenger" | "telegram" | "dashboard" | "admin" | "settings";
type Unread = { all: number; messenger: number; telegram: number };

export function SideRail({
  active,
  isAdmin,
  user,
  unread,
  onFilter,
  onSettings,
  settingsDot,
}: {
  active: RailPage;
  isAdmin: boolean;
  user: { name: string; email?: string; avatarUrl?: string | null };
  /** Counts the inbox already has; other pages load their own. */
  unread?: Unread;
  onFilter?: (f: "all" | "messenger" | "telegram") => void;
  onSettings?: () => void;
  settingsDot?: boolean;
}) {
  const own = useUnread(!unread);
  const counts = unread ?? own;
  return (
    <nav className="sticky top-0 hidden h-dvh w-[72px] shrink-0 flex-col items-center gap-2 border-r border-line bg-white py-4 sm:flex">
      <a href="/" aria-label="Chating" className="mb-3">
        <Logo className="size-10 shrink-0" />
      </a>
      <Item label="All chats" active={active === "all"} badge={counts.all} {...target("all", onFilter)}>
        <Icon d={paths.inbox} />
      </Item>
      <Item label="Messenger" active={active === "messenger"} badge={counts.messenger} {...target("messenger", onFilter)}>
        <PlatformIcon platform="messenger" className="size-5 text-messenger" />
      </Item>
      <Item label="Telegram" active={active === "telegram"} badge={counts.telegram} {...target("telegram", onFilter)}>
        <PlatformIcon platform="telegram" className="size-5 text-telegram" />
      </Item>
      <Item label="Dashboard: message stats" active={active === "dashboard"} href="/dashboard">
        <Icon d={paths.chart} />
      </Item>
      <div className="flex-1" />
      {isAdmin && (
        <Item label="Admin: API apps, users & data" active={active === "admin"} href="/admin">
          <Icon d={paths.shield} />
        </Item>
      )}
      <Item label="Settings" active={active === "settings"} dot={settingsDot} {...(onSettings ? { onClick: onSettings } : { href: "/?settings=1" })}>
        <Icon d={paths.settings} />
      </Item>
      {onSettings ? (
        <button onClick={onSettings} title={user.email ? `${user.name} (${user.email})` : user.name} aria-label="Account" className="mt-1 rounded-full">
          <UserAvatar name={user.name} src={user.avatarUrl ?? undefined} className="size-9 text-xs" />
        </button>
      ) : (
        <a href="/?settings=1" title={user.email ? `${user.name} (${user.email})` : user.name} aria-label="Account" className="mt-1 rounded-full">
          <UserAvatar name={user.name} src={user.avatarUrl ?? undefined} className="size-9 text-xs" />
        </a>
      )}
    </nav>
  );
}

/** In the inbox: switch the filter. Elsewhere: open the inbox on it. */
function target(f: "all" | "messenger" | "telegram", onFilter?: (f: "all" | "messenger" | "telegram") => void) {
  return onFilter ? { onClick: () => onFilter(f) } : { href: f === "all" ? "/" : `/?filter=${f}` };
}

function Item({ label, active, badge, dot, href, onClick, children }: { label: string; active: boolean; badge?: number; dot?: boolean; href?: string; onClick?: () => void; children: React.ReactNode }) {
  const cls = `relative grid size-11 place-items-center rounded-xl transition ${active ? "bg-paper text-ink" : "text-muted hover:bg-paper"}`;
  const body = (
    <>
      {children}
      {!!badge && <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{badge > 99 ? "99+" : badge}</span>}
      {dot && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-amber-500" />}
    </>
  );
  return href ? (
    <a href={href} title={label} aria-label={label} aria-current={active ? "page" : undefined} className={cls}>{body}</a>
  ) : (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={active} className={cls}>{body}</button>
  );
}

/** Unread totals for pages other than the inbox: loaded on open, then every minute while the tab is in front. */
function useUnread(enabled: boolean): Unread {
  const [u, setU] = useState<Unread>({ all: 0, messenger: 0, telegram: 0 });
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/api/conversations", { cache: "no-store" });
        if (!r.ok) return;
        const list = (await r.json()) as Conversation[];
        const next = { all: 0, messenger: 0, telegram: 0 };
        for (const c of list) {
          next.all += c.unread;
          next[c.platform] += c.unread;
        }
        if (!stopped) setU(next);
      } catch {
        /* keep the last counts */
      }
    };
    void load();
    const t = setInterval(load, 60_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", load);
    };
  }, [enabled]);
  return u;
}
