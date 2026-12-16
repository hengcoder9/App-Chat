"use client";

import { useId, useState } from "react";
import { Icon, paths } from "../icons";
import { UserAvatar } from "../UserAvatar";
import { LoadState, Notice, SectionHeader, btn, callJson, card, input, ring, type AdminUser, type Resource } from "./shared";

/** Everyone who can sign in: add, change role, reset password, delete. The list is shared with the Overview. */
export function Users({ users }: { users: Resource<AdminUser[]> }) {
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
      setMsg({ ok: false, text: r.j.error ?? "Failed" });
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
      if (await call("/api/admin/users", "POST", form, `Added ${form.email}. Share the password with them; they can change it in Settings.`)) {
        setForm({ name: "", email: "", password: "", role: "member" });
        setAdding(false);
      }
    } finally {
      setCreating(false);
    }
  }

  async function resetPassword(u: AdminUser) {
    const pw = prompt(`New password for ${u.email} (8+ characters). They will be signed out everywhere.`);
    if (pw) await call(`/api/admin/users/${u.id}`, "PATCH", { password: pw }, `Password changed for ${u.email}.`);
  }

  async function remove(u: AdminUser) {
    const owns = (u.telegramAccounts ?? 0) + (u.pages ?? 0);
    const chats = owns ? " Their Telegram accounts and Pages stay connected; only admins will see those chats." : " Chats are not affected.";
    if (confirm(`Delete ${u.email}? They won't be able to sign in any more.${chats}`)) await call(`/api/admin/users/${u.id}`, "DELETE", undefined, `Deleted ${u.email}.`);
  }

  const admins = list?.filter((u) => u.role === "admin").length ?? 0;

  return (
    <div>
      <SectionHeader
        title="Users"
        desc={
          <>
            Each person sees the chats of the Telegram accounts and Facebook Pages they connect, plus sample chats.{" "}
            <b className="font-semibold text-ink">Admins</b> see every chat (bot chats too) and can also manage API apps, connected accounts and users.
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
              Add user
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
            <h3 id="admin-add-user" className="font-semibold">Add a user</h3>
            <p className="mt-0.5 text-sm text-muted">They sign in with this email and the temporary password.</p>
            <div className="mt-4 grid gap-4 @lg:grid-cols-2">
              <Field label="Name">
                {(id) => <input id={id} className={input} placeholder="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
              </Field>
              <Field label="Email">
                {(id) => <input id={id} className={input} type="email" required placeholder="name@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" />}
              </Field>
              <Field label="Temporary password">
                {(id) => <input id={id} className={input} type="password" required minLength={8} placeholder="8+ characters" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />}
              </Field>
              <Field label="Role">
                {(id) => (
                  <select id={id} className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    <option value="member">Member: their own chats</option>
                    <option value="admin">Admin: full access</option>
                  </select>
                )}
              </Field>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className={btn.ghost}>Cancel</button>
              <button type="submit" disabled={creating} className={btn.primary}>{creating ? "Creating…" : "Create user"}</button>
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
                {list.length} user{list.length === 1 ? "" : "s"}
                <span className="font-normal text-muted"> · {admins} admin{admins === 1 ? "" : "s"}</span>
              </p>
              {users.loading && <span className="text-xs text-muted" role="status">Updating…</span>}
            </div>
            <div className="hidden grid-cols-[minmax(0,1fr)_8.5rem_15rem] gap-4 border-b border-line bg-paper/60 px-5 py-2 text-xs font-medium tracking-wide text-muted uppercase @2xl:grid" aria-hidden>
              <span>User</span>
              <span>Role</span>
              <span className="text-right">Actions</span>
            </div>
            <ul className="divide-y divide-line">
              {list.map((u) => (
                <li key={u.id} className="grid gap-3 px-4 py-3.5 sm:px-5 @2xl:grid-cols-[minmax(0,1fr)_8.5rem_15rem] @2xl:items-center @2xl:gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar name={u.name} src={u.avatarUrl} className="size-10 text-xs" />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-semibold">{u.name}</span>
                        {u.you && <span className="shrink-0 rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line">You</span>}
                      </div>
                      <div className="truncate text-xs text-muted">{u.email}</div>
                      <div className="text-[11px] text-muted">
                        Added {new Date(u.createdAt).toLocaleDateString()} · {connectedCount(u)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-[3.25rem] @2xl:contents">
                    <div>
                      {u.you ? (
                        <RoleBadge role={u.role} title="You can't change your own role" />
                      ) : (
                        <select
                          value={u.role}
                          aria-label={`Role for ${u.email}`}
                          title="Role"
                          onChange={(e) => void call(`/api/admin/users/${u.id}`, "PATCH", { role: e.target.value }, `${u.email} is now ${e.target.value === "admin" ? "an admin" : "a member"}.`)}
                          className={`min-h-11 rounded-full border px-3 py-1 text-xs sm:min-h-9 font-semibold ${u.role === "admin" ? "border-messenger/25 bg-messenger/5 text-messenger" : "border-line bg-paper text-ink/80"} ${ring}`}
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      )}
                    </div>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5 @2xl:ml-0 @2xl:justify-end">
                      {!u.you && (
                        <>
                          <button type="button" onClick={() => void resetPassword(u)} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs sm:min-h-9 font-medium text-muted transition hover:bg-paper hover:text-ink ${ring}`}>
                            <Icon d={paths.key} className="size-4" />
                            Reset password
                          </button>
                          <button type="button" onClick={() => void remove(u)} aria-label={`Delete ${u.email}`} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs sm:min-h-9 font-medium text-rose-600 transition hover:bg-rose-50 ${ring}`}>
                            <Icon d={paths.trash} className="size-4" />
                            Delete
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
        {list && users.error && <Notice ok={false}>Couldn&rsquo;t refresh the list: {users.error}</Notice>}
      </div>
    </div>
  );
}

/** "2 Telegram accounts · 1 Page", or "Nothing connected". */
function connectedCount(u: AdminUser) {
  const tg = u.telegramAccounts ?? 0;
  const pages = u.pages ?? 0;
  const parts = [tg && `${tg} Telegram account${tg === 1 ? "" : "s"}`, pages && `${pages} Page${pages === 1 ? "" : "s"}`].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing connected";
}

function RoleBadge({ role, title }: { role: AdminUser["role"]; title?: string }) {
  return (
    <span title={title} className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${role === "admin" ? "border-messenger/25 bg-messenger/5 text-messenger" : "border-line bg-paper text-ink/80"}`}>
      {role === "admin" && <Icon d={paths.shield} className="size-3.5" />}
      {role === "admin" ? "Admin" : "Member"}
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
