"use client";

import { useId, useState } from "react";
import { Icon, paths } from "../icons";
import { PlanPill } from "../Plans";
import { UserAvatar } from "../UserAvatar";
import { useLang, useT } from "../LanguageProvider";
import { admin as A } from "@/lib/i18n/admin";
import { common } from "@/lib/i18n/common";
import { formatDate, type Entry, type Vars } from "@/lib/i18n";
import { LoadState, Notice, SectionHeader, btn, callJson, card, input, ring, type AdminUser, type Resource } from "./shared";

/** Everyone who can sign in: add, change role, reset password, delete. The list is shared with the Overview. */
export function Users({ users }: { users: Resource<AdminUser[]> }) {
  const t = useT();
  const { lang } = useLang();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "member" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const list = users.data;

  async function call(url: string, method: string, body?: object, ok?: string) {
    setMsg(null);
    const r = await callJson(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    // Some answers have no body; only the status matters then.
    if (!r.ok && !(r.status >= 200 && r.status < 300)) {
      setMsg({ ok: false, text: r.j.error ?? t(A.failed) });
      return false;
    }
    if (ok) setMsg({ ok: true, text: ok });
    await users.reload();
    return true;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      if (await call("/api/admin/users", "POST", form, t(A.addedUser, { email: form.email }))) {
        setForm({ name: "", email: "", password: "", role: "member" });
        setAdding(false);
      }
    } finally {
      setCreating(false);
    }
  }

  async function resetPassword(u: AdminUser) {
    const pw = prompt(t(A.resetPasswordPrompt, { email: u.email }));
    if (pw) await call(`/api/admin/users/${u.id}`, "PATCH", { password: pw }, t(A.passwordChanged, { email: u.email }));
  }

  /** Admin → plan: give time, lifetime, or end access now (members only). */
  async function changePlan(u: AdminUser, choice: string) {
    const url = `/api/admin/users/${u.id}/subscription`;
    const add = PLAN_TIME.find((t) => t.value === choice);
    if (add) return void (await call(url, "POST", { action: "add", ...add.body }, t(A.gaveTime, { name: u.name, time: t(add.label) })));
    if (choice === "lifetime" && confirm(t(A.lifetimeConfirm, { name: u.name }))) await call(url, "POST", { action: "lifetime" }, t(A.lifetimeDone, { name: u.name }));
    if (choice === "end" && confirm(t(A.endConfirm, { name: u.name }))) await call(url, "POST", { action: "end" }, t(A.endDone, { name: u.name }));
  }

  async function remove(u: AdminUser) {
    const owns = (u.telegramAccounts ?? 0) + (u.pages ?? 0);
    const chats = t(owns ? A.deleteConfirmOwns : A.deleteConfirmNoChats);
    if (confirm(t(A.deleteConfirm, { email: u.email }) + chats)) await call(`/api/admin/users/${u.id}`, "DELETE", undefined, t(A.deletedUser, { email: u.email }));
  }

  const admins = list?.filter((u) => u.role === "admin").length ?? 0;

  return (
    <div>
      <SectionHeader
        title={t(A.navUsers)}
        desc={
          <>
            {t(A.usersDescBefore)} <b className="font-semibold text-ink">{t(A.usersDescAdmins)}</b> {t(A.usersDescAfter)}
          </>
        }
        actions={
          !adding && (
            <button
              type="button"
              onClick={() => {
                setAdding(true);
                setMsg(null);
              }}
              className={btn.primary}
            >
              <Icon d={paths.plus} className="size-4" />
              {t(A.addUser)}
            </button>
          )
        }
      />

      <div className="space-y-4">
        {msg && (
          <Notice ok={msg.ok} onClose={() => setMsg(null)}>
            {msg.text}
          </Notice>
        )}

        {adding && (
          <form onSubmit={add} className={`${card} @container p-4 sm:p-5`} aria-labelledby="admin-add-user">
            <h3 id="admin-add-user" className="font-semibold">{t(A.addAUser)}</h3>
            <p className="mt-0.5 text-sm text-muted">{t(A.addUserHint)}</p>
            <div className="mt-4 grid gap-4 @lg:grid-cols-2">
              <Field label={t(A.name)}>
                {(id) => <input id={id} className={input} placeholder={t(A.fullName)} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
              </Field>
              <Field label={t(A.email)}>
                {(id) => <input id={id} className={input} type="email" required placeholder="name@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" />}
              </Field>
              <Field label={t(A.tempPassword)}>
                {(id) => <input id={id} className={input} type="password" required minLength={8} placeholder={t(A.eightPlusChars)} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />}
              </Field>
              <Field label={t(A.role)}>
                {(id) => (
                  <select id={id} className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    <option value="member">{t(A.roleMemberOption)}</option>
                    <option value="admin">{t(A.roleAdminOption)}</option>
                  </select>
                )}
              </Field>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className={btn.ghost}>{t(common.cancel)}</button>
              <button type="submit" disabled={creating} className={btn.primary}>{creating ? t(A.creating) : t(A.createUser)}</button>
            </div>
          </form>
        )}

        {!list ? (
          <LoadState error={users.error} onRetry={() => void users.reload()} rows={4} />
        ) : (
          // The table layout follows the card's own width (not the screen's): beside the side menus there is
          // far less room than the screen width suggests.
          <div className={`${card} @container overflow-hidden`}>
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <p className="text-sm font-medium">
                {t(list.length === 1 ? A.usersOne : A.usersMany, { count: list.length })}
                <span className="font-normal text-muted"> · {t(admins === 1 ? A.adminsOne : A.adminsMany, { count: admins })}</span>
              </p>
              {users.loading && <span className="text-xs text-muted" role="status">{t(A.updating)}</span>}
            </div>
            <div className="hidden grid-cols-[minmax(0,1fr)_10rem_15rem] gap-4 border-b border-line bg-paper/60 px-5 py-2 text-xs font-medium tracking-wide text-muted uppercase @2xl:grid" aria-hidden>
              <span>{t(A.colUser)}</span>
              <span>{t(A.colRolePlan)}</span>
              <span className="text-right">{t(A.colActions)}</span>
            </div>
            <ul className="divide-y divide-line">
              {list.map((u) => (
                <li key={u.id} className="grid gap-3 px-4 py-3.5 sm:px-5 @2xl:grid-cols-[minmax(0,1fr)_10rem_15rem] @2xl:items-center @2xl:gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar name={u.name} src={u.avatarUrl} className="size-10 text-xs" />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-semibold">{u.name}</span>
                        {u.you && <span className="shrink-0 rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line">{t(A.you)}</span>}
                      </div>
                      <div className="truncate text-xs text-muted">{u.email}</div>
                      <div className="text-[11px] text-muted">
                        {t(A.addedOn, { date: formatDate(lang, u.createdAt, { day: "numeric", month: "short", year: "numeric" }) })} · {connectedCount(u, t)}
                      </div>
                      {u.role === "member" && u.access && <PlanPill access={u.access} style="admin" className="mt-1.5" />}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-[3.25rem] @2xl:contents">
                    <div className="flex flex-wrap gap-2 @2xl:flex-col @2xl:items-start">
                      {u.you ? (
                        <RoleBadge role={u.role} title={t(A.cantChangeOwnRole)} />
                      ) : (
                        <select
                          value={u.role}
                          aria-label={t(A.roleFor, { email: u.email })}
                          title={t(A.role)}
                          onChange={(e) => void call(`/api/admin/users/${u.id}`, "PATCH", { role: e.target.value }, t(e.target.value === "admin" ? A.nowAdmin : A.nowMember, { email: u.email }))}
                          className={`min-h-11 rounded-full border px-3 py-1 text-xs sm:min-h-9 font-semibold ${u.role === "admin" ? "border-messenger/25 bg-messenger/5 text-messenger" : "border-line bg-paper text-ink/80"} ${ring}`}
                        >
                          <option value="member">{t(A.roleMember)}</option>
                          <option value="admin">{t(A.roleAdmin)}</option>
                        </select>
                      )}
                      {u.role === "member" && (
                        <select
                          value=""
                          aria-label={t(A.changePlanOf, { email: u.email })}
                          title={t(A.plan)}
                          onChange={(e) => void changePlan(u, e.target.value)}
                          className={`min-h-11 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink/80 sm:min-h-9 ${ring}`}
                        >
                          <option value="" disabled>
                            {t(A.changePlan)}
                          </option>
                          {/* A lifetime member can't be given more time; only ending access changes anything. */}
                          {u.access?.kind !== "lifetime" && (
                            <>
                              <optgroup label={t(A.giveTime)}>
                                {PLAN_TIME.map((pt) => (
                                  <option key={pt.value} value={pt.value}>
                                    +{t(pt.label)}
                                  </option>
                                ))}
                              </optgroup>
                              <option value="lifetime">{t(A.lifetime)}</option>
                            </>
                          )}
                          <option value="end">{u.access?.kind === "lifetime" ? t(A.endLifetimeNow) : t(A.endAccessNow)}</option>
                        </select>
                      )}
                    </div>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5 @2xl:ml-0 @2xl:justify-end">
                      {!u.you && (
                        <>
                          <button type="button" onClick={() => void resetPassword(u)} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs sm:min-h-9 font-medium text-muted transition hover:bg-paper hover:text-ink ${ring}`}>
                            <Icon d={paths.key} className="size-4" />
                            {t(A.resetPassword)}
                          </button>
                          <button type="button" onClick={() => void remove(u)} aria-label={t(A.deleteX, { email: u.email })} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs sm:min-h-9 font-medium text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15 ${ring}`}>
                            <Icon d={paths.trash} className="size-4" />
                            {t(common.delete)}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {list && users.error && <Notice ok={false}>{t(A.couldntRefreshList, { error: users.error })}</Notice>}
      </div>
    </div>
  );
}

/** What an admin can give by hand (Admin → Users → Change plan). */
const PLAN_TIME: { value: string; label: Entry; body: { days: number } | { months: number } }[] = [
  { value: "d3", label: A.time3Days, body: { days: 3 } },
  { value: "m1", label: A.time1Month, body: { months: 1 } },
  { value: "m3", label: A.time3Months, body: { months: 3 } },
  { value: "m6", label: A.time6Months, body: { months: 6 } },
  { value: "m12", label: A.time12Months, body: { months: 12 } },
];

/** "2 Telegram accounts · 1 Page", or "Nothing connected". */
function connectedCount(u: AdminUser, t: (e: Entry, vars?: Vars) => string) {
  const tg = u.telegramAccounts ?? 0;
  const pages = u.pages ?? 0;
  const parts = [tg && t(tg === 1 ? A.tgAccountsOne : A.tgAccountsMany, { count: tg }), pages && t(pages === 1 ? A.pagesOne : A.pagesMany, { count: pages })].filter(Boolean);
  return parts.length ? parts.join(" · ") : t(A.nothingConnected);
}

function RoleBadge({ role, title }: { role: AdminUser["role"]; title?: string }) {
  const t = useT();
  return (
    <span title={title} className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${role === "admin" ? "border-messenger/25 bg-messenger/5 text-messenger" : "border-line bg-paper text-ink/80"}`}>
      {role === "admin" && <Icon d={paths.shield} className="size-3.5" />}
      {role === "admin" ? t(A.roleAdmin) : t(A.roleMember)}
    </span>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      {children(id)}
    </div>
  );
}
