"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Conversation } from "@/lib/types";
import { Icon, PlatformIcon, paths } from "./icons";
import { useT } from "./LanguageProvider";
import { inbox } from "@/lib/i18n/inbox";

/** One way to call: a link into another app (this app can't make calls itself). */
type CallOption = {
  key: string;
  label: string;
  hint: string;
  href: string;
  /** Web links open in a new tab; app links (tg:, tel:) open in place, which hands them to the app. */
  newTab: boolean;
  icon: "telegram" | "messenger" | "phone";
};

/** Subtitle of your own Saved Messages chat (set by lib/platforms/telegram-user.ts). */
const SAVED_MESSAGES_SUBTITLE = "Your cloud chat";
/** Telegram's service notifications account: nobody to call. */
const TG_SERVICE_USER_ID = "777000";

/** The ways to call this chat's person; none for bots, groups, channels, Saved Messages and sample chats. */
function useCallOptions(c: Conversation): CallOption[] {
  const t = useT();
  if (c.demo) return [];
  if (c.platform === "telegram") {
    // Your own accounts only, chats with a person (the bot's chats can't be called).
    if (c.source !== "user" || c.tgKind !== "user" || c.subtitle === SAVED_MESSAGES_SUBTITLE) return [];
    // Deleted accounts and Telegram's service account (flagged by the sync; 777000 also before its next sync).
    if (c.tgNoCall || c.externalId === TG_SERVICE_USER_ID) return [];
    const opts: CallOption[] = [];
    if (c.tgUsername) {
      opts.push({ key: "tg", label: t(inbox.callInTelegram), hint: t(inbox.callInTelegramHint), href: `https://t.me/${encodeURIComponent(c.tgUsername)}`, newTab: true, icon: "telegram" });
    } else if (/^\d+$/.test(c.externalId)) {
      // No username: the Telegram app opens the person by id when the account there already knows them.
      opts.push({ key: "tg", label: t(inbox.callInTelegram), hint: t(inbox.callInTelegramIdHint), href: `tg://user?id=${c.externalId}`, newTab: false, icon: "telegram" });
    }
    const digits = c.tgPhone?.replace(/\D/g, "");
    if (digits) {
      opts.push({ key: "tel", label: t(inbox.phoneCall, { number: `+${digits}` }), hint: t(inbox.phoneCallHint), href: `tel:+${digits}`, newTab: false, icon: "phone" });
    }
    return opts;
  }
  if (c.platform === "messenger") {
    const q = new URLSearchParams();
    if (c.accountId) q.set("asset_id", c.accountId);
    q.set("selected_item_id", c.externalId);
    q.set("thread_type", "FB_MESSAGE");
    return [{ key: "mbs", label: t(inbox.openBusinessSuite), hint: t(inbox.openBusinessSuiteHint), href: `https://business.facebook.com/latest/inbox/all?${q}`, newTab: true, icon: "messenger" }];
  }
  return [];
}

/**
 * Round phone button in the chat header with a small menu of ways to call; nothing when the chat can't be called.
 * Give it key={c.id}, so another chat starts with the menu closed.
 */
export function CallMenu({ c }: { c: Conversation }) {
  const t = useT();
  const options = useCallOptions(c);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    // Focus the first option, so the keyboard can pick at once.
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  if (!options.length) return null;

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            close(true);
          }
        }}
        title={t(inbox.call)}
        aria-label={t(inbox.call)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={`grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 sm:size-10 ${open ? "bg-paper text-ink" : ""}`}
      >
        <Icon d={paths.phone} className="size-[18px]" />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={t(inbox.callOptions)}
          onKeyDown={onMenuKey}
          className="animate-pop absolute top-full right-0 z-30 mt-2 w-[min(18rem,calc(100vw-4rem))] rounded-xl border border-line bg-surface p-1.5 text-ink shadow-lg dark:shadow-black/40"
        >
          {options.map((o) => (
            <a
              key={o.key}
              role="menuitem"
              href={o.href}
              {...(o.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              // Focus goes back to the button for every option; focusing in this (now background) tab doesn't pull focus from a new one.
              onClick={() => close(true)}
              className="flex items-start gap-3 rounded-lg px-3 py-2.5 outline-none hover:bg-paper focus-visible:bg-paper"
            >
              <span className="mt-0.5 shrink-0 text-muted">
                {o.icon === "phone" ? <Icon d={paths.phone} className="size-[18px]" /> : <PlatformIcon platform={o.icon} className={`size-[18px] ${o.icon === "telegram" ? "text-telegram" : "text-messenger"}`} />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium break-words">{o.label}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">{o.hint}</span>
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
