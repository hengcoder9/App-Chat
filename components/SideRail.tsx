"use client";

import { useEffect, useState } from "react";
import type { Conversation } from "@/lib/types";
import { Icon, MessengerIcon, paths } from "./icons";
import { Logo } from "./Logo";
import { UserAvatar } from "./UserAvatar";
import { useT } from "./LanguageProvider";
import { common } from "@/lib/i18n/common";
import { inbox } from "@/lib/i18n/inbox";

/*
 * The app's left menu column on wider screens (phones have a bottom bar instead), shared by the inbox,
 * Dashboard and Admin. In the inbox the chat items switch its filter in place (`onFilter`); on the other
 * pages they're links that open the inbox on that filter (/?filter=…), and Settings opens its panel.
 */

export type RailPage = "all" | "messenger" | "telegram" | "dashboard" | "admin" | "settings" | "plan";
type Unread = { all: number; messenger: number; telegram: number };

export function SideRail({
  active,
  isAdmin,
  user,
  unread,
  onFilter,
  onSettings,
  onPlan,
  settingsDot,
}: {
  active: RailPage;
  isAdmin: boolean;
  user: { name: string; email?: string; avatarUrl?: string | null };
  /** Counts the inbox already has; other pages load their own. */
  unread?: Unread;
  onFilter?: (f: "all" | "messenger" | "telegram") => void;
  onSettings?: () => void;
  /** Members: open the Plan panel in place (elsewhere the item links to /?plans=1). Admins have no Plan item. */
  onPlan?: () => void;
  settingsDot?: boolean;
}) {
  const t = useT();
  const own = useUnread(!unread);
  const counts = unread ?? own;
  return (
    <nav className="sticky top-0 hidden h-dvh w-20 shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-4 sm:flex">
      <a href="/" aria-label="Chating" className="mb-3">
        <Logo className="size-10 shrink-0" />
      </a>
      <Item label={t(inbox.navAllChats)} short={t(inbox.navChats)} active={active === "all"} badge={counts.all} {...target("all", onFilter)}>
        <Icon d={paths.inbox} />
      </Item>
      <Item label="Messenger" short="Messenger" tone="messenger" active={active === "messenger"} badge={counts.messenger} {...target("messenger", onFilter)}>
        <MessengerIcon className="size-[22px]" />
      </Item>
      <Item label="Telegram" short="Telegram" tone="telegram" active={active === "telegram"} badge={counts.telegram} {...target("telegram", onFilter)}>
        <TelegramMark className="size-[22px]" />
      </Item>
      <Item label={t(inbox.navDashboardLong)} short={t(inbox.navStats)} active={active === "dashboard"} href="/dashboard">
        <Icon d={paths.chart} />
      </Item>
      <div className="flex-1" />
      {isAdmin ? (
        <Item label={t(inbox.navAdminLong)} short={t(inbox.navAdminShort)} active={active === "admin"} href="/admin">
          <Icon d={paths.shield} />
        </Item>
      ) : (
        <Item label={t(inbox.navYourPlan)} short={t(inbox.navPlan)} active={active === "plan"} {...(onPlan ? { onClick: onPlan } : { href: "/?plans=1" })}>
          <Icon d={paths.card} />
        </Item>
      )}
      <Item label={t(common.settings)} short={t(common.settings)} active={active === "settings"} dot={settingsDot} {...(onSettings ? { onClick: onSettings } : { href: "/?settings=1" })}>
        <Icon d={paths.settings} />
      </Item>
      {onSettings ? (
        <button onClick={onSettings} title={user.email ? `${user.name} (${user.email})` : user.name} aria-label={t(inbox.navAccount)} className="mt-1 rounded-full">
          <UserAvatar name={user.name} src={user.avatarUrl ?? undefined} className="size-9 text-xs" />
        </button>
      ) : (
        <a href="/?settings=1" title={user.email ? `${user.name} (${user.email})` : user.name} aria-label={t(inbox.navAccount)} className="mt-1 rounded-full">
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

/** Telegram's round mark (circle with the paper plane cut out), so it sits as solid as Messenger's bubble. */
function TelegramMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="10" fill="currentColor" />
      <path fill="#fff" d="M6.9 11.7 16.3 8c.45-.16.84.11.7.78l-1.6 7.56c-.12.54-.44.67-.89.42l-2.45-1.8-1.18 1.14c-.13.13-.24.24-.5.24l.18-2.5 4.53-4.1c.2-.17-.04-.27-.3-.1l-5.6 3.53-2.42-.76c-.52-.16-.53-.52.12-.77Z" />
    </svg>
  );
}

const TONES = {
  // Grey until hovered or picked, then the platform's own colour.
  messenger: { on: "bg-messenger/10 text-messenger", hover: "hover:text-messenger" },
  telegram: { on: "bg-telegram/10 text-telegram", hover: "hover:text-telegram" },
  plain: { on: "bg-ink/[0.06] text-ink", hover: "hover:text-ink" },
};

function Item({ label, short, tone = "plain", active, badge, dot, href, onClick, children }: { label: string; short: string; tone?: keyof typeof TONES; active: boolean; badge?: number; dot?: boolean; href?: string; onClick?: () => void; children: React.ReactNode }) {
  const t = TONES[tone];
  const cls = `group relative flex w-16 flex-col items-center gap-1 rounded-xl px-1 pt-2 pb-1.5 text-[10px] leading-none font-medium transition-colors focus-visible:ring-2 focus-visible:ring-messenger/40 focus-visible:outline-none ${
    active ? t.on : `text-muted hover:bg-paper ${t.hover}`
  }`;
  const body = (
    <>
      {/* Bar on the rail's edge marking the page you're on. */}
      {active && <span aria-hidden className="absolute top-1/2 -left-2 h-7 w-[3px] -translate-y-1/2 rounded-r-full bg-current" />}
      <span className="relative grid size-6 place-items-center transition-transform group-active:scale-95">
        {children}
        {dot && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-surface" />}
      </span>
      {/* Unread count in the tile's corner, clear of the icon. */}
      {!!badge && <span className="absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[9px] leading-none font-bold text-white ring-2 ring-surface">{badge > 99 ? "99+" : badge}</span>}
      {/* In Khmer, leading-none with truncate would clip vowels above and below the line. */}
      <span className="max-w-full truncate in-[.lang-km]:py-px in-[.lang-km]:leading-[1.5]">{short}</span>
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
