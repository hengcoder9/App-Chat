"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import type { SessionUser } from "@/lib/types";
import { Icon, paths } from "./icons";
import { UserAvatar } from "./UserAvatar";
import { useBlockFileDrop } from "./useBlockFileDrop";
import { Billing } from "./admin/Billing";
import { Connections } from "./admin/Connections";
import { DataSection } from "./admin/DataSection";
import { connectionsSummary } from "./admin/health";
import { Overview } from "./admin/Overview";
import { Users } from "./admin/Users";
import { useT } from "./LanguageProvider";
import { admin as A } from "@/lib/i18n/admin";
import { Dot, SectionLink, getList, getObject, mb, ring, useNum, sectionOf, useResource, type AdminUser, type DataInfo, type Section, type StatusInfo, type Summary, type Tone } from "./admin/shared";

/*
 * Admin: a page header, a section menu (a column on wider screens, a scrolling row on phones) and the
 * chosen section, kept in the URL as ?section=… (Overview when missing or unknown). The connection status and
 * users load on open, side by side; the stored-data summary (slow: it counts every message) only once the
 * Overview or Data section is shown. They are shared by the menu, the Overview and the Users and Data
 * sections, reloaded when Users or Data is opened again, and one failing never stops the others.
 */

interface NavItem {
  id: Section;
  label: string;
  icon: string;
  /** Small line under the label (wide screens) or count chip (phones). */
  meta?: { text: string; short?: string; tone?: Tone };
}

export default function AdminPanel({ me }: { me: SessionUser }) {
  useBlockFileDrop();
  const t = useT();
  const num = useNum();
  const section = sectionOf(useSearchParams().get("section"));

  const status = useResource(() => getObject<StatusInfo>("/api/status"));
  const users = useResource(() => getList<AdminUser>("/api/admin/users"));
  const data = useResource(() => getObject<DataInfo>("/api/admin/data"), section === "overview" || section === "data");
  const summary: Summary = { status, users, data };

  // Opening Users or Data again shows fresh numbers (as the old tabs did), and keyboard and screen-reader
  // users land on the new section's heading instead of the top of the page. Not on the first render: the
  // first load is already running and focus stays where the browser put it.
  const shown = useRef(section);
  const { reload: reloadUsers, loading: usersLoading } = users;
  const { reload: reloadData, idle: dataIdle, loading: dataLoading } = data;
  useEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    if (section === "users" && !usersLoading) void reloadUsers();
    // The first time Data is shown, `enabled` above starts its load; never start a second count while one runs.
    if (section === "data" && !dataIdle && !dataLoading) void reloadData();
    document.querySelector<HTMLElement>("#admin-section [data-section-heading]")?.focus({ preventScroll: true });
  }, [section, reloadUsers, reloadData, dataIdle, usersLoading, dataLoading]);

  const conn = status.data ? connectionsSummary(status.data, t) : null;
  const admins = users.data?.filter((u) => u.role === "admin").length ?? 0;
  const items: NavItem[] = [
    { id: "overview", label: t(A.navOverview), icon: paths.grid, meta: conn ? { text: conn.issues ? conn.text : conn.working ? t(A.allGood) : t(A.nothingSetUpYet), short: conn.issues ? String(conn.issues) : undefined, tone: conn.issues ? conn.tone : conn.working ? "ok" : "off" } : status.error ? { text: t(A.couldntCheck) } : undefined },
    { id: "connections", label: t(A.navConnections), icon: paths.plug, meta: conn ? { text: conn.text, tone: conn.tone } : status.error ? { text: t(A.couldntCheck) } : undefined },
    { id: "users", label: t(A.navUsers), icon: paths.users, meta: users.data ? { text: `${t(users.data.length === 1 ? A.usersOne : A.usersMany, { count: users.data.length })} · ${t(admins === 1 ? A.adminsOne : A.adminsMany, { count: admins })}`, short: String(users.data.length) } : users.error ? { text: t(A.couldntLoad) } : undefined },
    {
      id: "billing",
      label: t(A.navBilling),
      icon: paths.card,
      meta: status.data?.billing ? (status.data.billing.configured ? { text: t(A.paymentsSetUp), tone: "ok" } : { text: t(A.paymentsNotSetUp), short: "!", tone: "warn" }) : status.error ? { text: t(A.couldntCheck) } : undefined,
    },
    // Not counted until Overview or Data is opened: the line stays empty rather than looking like it's loading.
    { id: "data", label: t(A.navData), icon: paths.database, meta: data.data ? { text: `${t(data.data.chats === 1 ? A.chatsOne : A.chatsMany, { count: num(data.data.chats) })} · ${mb(data.data.files.bytes)}` } : data.error ? { text: t(A.couldntLoad) } : data.idle ? { text: "" } : undefined },
  ];

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur md:static md:bg-surface">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 pt-3 pb-3 sm:px-6 md:py-5">
          <Link href="/" className={`-ml-2.5 grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-paper sm:hidden ${ring}`} aria-label={t(A.backToInbox)}>
            <Icon d={paths.back} />
          </Link>
          <span className="hidden size-11 shrink-0 place-items-center rounded-2xl bg-ink text-on-ink sm:grid">
            <Icon d={paths.shield} className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold tracking-tight sm:text-2xl">{t(A.title)}</h1>
            <p className="hidden truncate text-sm text-muted sm:block">{t(A.subtitle)}</p>
          </div>
          <div className="hidden min-w-0 items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3.5 pl-1 shadow-sm sm:flex" title={me.email}>
            <UserAvatar name={me.name} src={me.avatarUrl} className="size-8 text-[11px]" />
            <div className="min-w-0 leading-tight">
              <div className="text-[11px] text-muted">{t(A.signedInAs)}</div>
              <div className="max-w-[14rem] truncate text-sm font-medium">{me.email}</div>
            </div>
          </div>
        </div>
        <PhoneNav items={items} section={section} />
      </header>

      <div className="mx-auto max-w-6xl px-4 pt-5 pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] sm:px-6 md:flex md:items-start md:gap-8 md:pt-6">
        <SideNav items={items} section={section} />
        <main className="min-w-0 max-w-4xl flex-1" id="admin-section">
          {section === "overview" ? (
            <Overview summary={summary} />
          ) : section === "connections" ? (
            <Connections onChanged={() => void status.reload()} billing={status.data?.billing} />
          ) : section === "users" ? (
            <Users users={users} />
          ) : section === "billing" ? (
            <Billing />
          ) : (
            <DataSection data={data} />
          )}
        </main>
      </div>
    </div>
  );
}

/** Wider screens: a column of sections, each with a short status line. */
function SideNav({ items, section }: { items: NavItem[]; section: Section }) {
  const t = useT();
  return (
    <nav aria-label={t(A.adminSections)} className="sticky top-6 hidden w-[220px] shrink-0 md:block">
      <ul className="space-y-1">
        {items.map((it) => {
          const active = it.id === section;
          return (
            <li key={it.id}>
              <SectionLink
                to={it.id}
                current={active}
                className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${active ? "bg-surface text-ink shadow-sm ring-1 ring-line" : "text-ink/75 hover:bg-surface/70 hover:text-ink"} ${ring}`}
              >
                <span className={`grid size-9 shrink-0 place-items-center rounded-lg transition ${active ? "bg-ink text-on-ink" : "bg-surface text-muted ring-1 ring-line group-hover:text-ink"}`}>
                  <Icon d={it.icon} className="size-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{it.label}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                    {it.meta ? (
                      <>
                        {it.meta.tone && <Dot tone={it.meta.tone} className="size-1.5" />}
                        <span className="truncate">{it.meta.text || "\u00a0"}</span>
                      </>
                    ) : (
                      <span className="block h-3 w-20 animate-pulse rounded bg-gray-200/80 dark:bg-white/10" aria-hidden />
                    )}
                  </span>
                </span>
              </SectionLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Phones and small tablets: a row of sections under the title that scrolls sideways (the page itself never does). */
function PhoneNav({ items, section }: { items: NavItem[]; section: Section }) {
  const activeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [section]);
  const t = useT();
  return (
    <nav aria-label={t(A.adminSections)} className="md:hidden">
      {/* relative: keeps the pills' absolutely positioned screen-reader labels inside this scrolling row (else they widen the page). */}
      <ul className="relative mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 pb-3 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden">
        {items.map((it) => {
          const active = it.id === section;
          const chip = it.meta?.short;
          return (
            <li key={it.id} className="shrink-0">
              <SectionLink
                to={it.id}
                current={active}
                ref={active ? activeRef : undefined}
                className={`flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition ${active ? "bg-ink text-on-ink shadow-sm" : "bg-paper text-ink/80 ring-1 ring-line hover:text-ink"} ${ring}`}
              >
                <Icon d={it.icon} className="size-4" />
                {it.label}
                {it.meta?.tone && it.meta.tone !== "ok" && it.meta.tone !== "off" ? (
                  <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold ${it.meta.tone === "bad" ? "bg-rose-500 text-white" : "bg-amber-400 text-ink dark:text-on-ink"}`}>
                    {chip ?? "!"}
                    <span className="sr-only"> {it.meta.text}</span>
                  </span>
                ) : chip ? (
                  <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold ${active ? "bg-on-ink/20 text-on-ink" : "bg-surface text-muted ring-1 ring-line"}`}>
                    {chip}
                    <span className="sr-only"> {it.meta?.text}</span>
                  </span>
                ) : null}
              </SectionLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
