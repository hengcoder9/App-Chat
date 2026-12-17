"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Access, AppStatus, BillingInfo, SessionUser } from "@/lib/types";
import { PhoneTabBar, PhoneTabBarSpace } from "./PhoneTabBar";
import { PlansScreen, fetchBilling } from "./Plans";
import { SettingsPanel } from "./SettingsPanel";
import { SideRail } from "./SideRail";

/*
 * What a member whose trial or plan has ended sees instead of the inbox or the dashboard: the plans, with the
 * usual menus, so Settings (profile, password, sign out) stays reachable. No chats are fetched here (the
 * chat APIs answer 402 for them anyway). `onUnlocked` runs once a payment made here is through, or time was
 * added some other way (a callback, an admin): the plan is asked for again on open, when the tab comes back to
 * the front, and every minute while it is in front.
 */
const NO_UNREAD = { all: 0, messenger: 0, telegram: 0 };
const REFRESH_MS = 60_000;

export function LockedView({ user: initialUser, info: initialInfo, onUnlocked }: { user: SessionUser; info: BillingInfo; onUnlocked: (a: Access) => void }) {
  const [user, setUser] = useState(initialUser);
  const [info, setInfo] = useState(initialInfo);
  const [showSettings, setShowSettings] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch("/api/status", { cache: "no-store" });
      if (r.status === 401) return void (window.location.href = "/login");
      if (r.ok) setStatus((await r.json()) as AppStatus);
    } catch {
      /* Settings shows what it has */
    }
  }, []);

  // ?settings=1 (from other pages' menus, or back from Facebook) opens Settings; ?plans=1 is this screen already.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("settings")) {
      setShowSettings(true);
      setFlash(q.get("fb"));
    }
    if (q.size) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (showSettings && !status) void loadStatus();
  }, [showSettings, status, loadStatus]);

  const onAccess = useCallback((a: Access) => a.active && onUnlocked(a), [onUnlocked]);

  // The plan again (the server also checks recent payments that may have been paid meanwhile), and a nudge so
  // this member's Telegram accounts keep syncing: /api/updates answers 402 here but still starts the sync.
  const unlockedRef = useRef(onUnlocked);
  useEffect(() => {
    unlockedRef.current = onUnlocked;
  });
  useEffect(() => {
    let last = 0;
    let stopped = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 10_000) return;
      last = Date.now();
      void fetch("/api/updates?visible=1", { cache: "no-store" }).catch(() => {});
      const b = await fetchBilling();
      if (stopped || !b) return;
      setInfo(b);
      if (b.access.active) unlockedRef.current(b.access);
    };
    void refresh();
    const t = setInterval(() => void refresh(), REFRESH_MS);
    const wake = () => void refresh();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, []);

  return (
    <div className="flex h-dvh overflow-hidden">
      <SideRail active={showSettings ? "settings" : "plan"} isAdmin={false} user={user} unread={NO_UNREAD} onSettings={() => setShowSettings(true)} onPlan={() => setShowSettings(false)} />
      <main className="scroll-thin min-w-0 flex-1 overflow-y-auto">
        <PlansScreen info={info} variant="locked" onAccess={onAccess} />
        <PhoneTabBarSpace />
      </main>
      <PhoneTabBar active={showSettings ? "settings" : "plan"} isAdmin={false} user={user} onPlan={() => setShowSettings(false)} onSettings={() => setShowSettings(true)} />
      {showSettings && (
        <SettingsPanel
          user={user}
          status={status}
          flash={flash}
          access={info.access}
          onPlans={() => setShowSettings(false)}
          onClose={() => {
            setShowSettings(false);
            setFlash(null);
          }}
          onRefresh={() => void loadStatus()}
          onUserChange={setUser}
        />
      )}
    </div>
  );
}
