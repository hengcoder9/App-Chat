"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppStatus } from "@/lib/types";
import { Icon, paths } from "../icons";

/* ---------------- Requests ---------------- */

/** Reads a JSON answer for the admin page. Throws a plain-English message when the answer isn't usable. */
async function getAnswer(url: string): Promise<unknown> {
  let r: Response;
  try {
    r = await fetch(url, { cache: "no-store" });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection.");
  }
  if (r.status === 401) {
    window.location.href = "/login";
    throw new Error("Your session has ended. Sign in again.");
  }
  const j = (await r.json().catch(() => null)) as unknown;
  if (r.ok && j !== null && typeof j === "object" && !(j as { error?: unknown }).error) return j;
  if (r.status === 403) throw new Error("Only admins can see this.");
  if (r.status === 504) throw new Error("The server took too long to answer. Try again.");
  throw new Error((j as { error?: string } | null)?.error ?? `Couldn't load this (${r.status}).`);
}

/**
 * GETs a JSON list for the admin page. Throws a plain-English message when the answer isn't one
 * (an { error } from the server, or a platform error page), so it is never put in place of the list.
 */
export async function getList<T>(url: string): Promise<T[]> {
  const j = await getAnswer(url);
  if (Array.isArray(j)) return j as T[];
  throw new Error("Couldn't load this list.");
}

/** GETs a JSON object for the admin page (same errors as getList). */
export async function getObject<T>(url: string): Promise<T> {
  const j = await getAnswer(url);
  if (Array.isArray(j)) throw new Error("Couldn't load this.");
  return j as T;
}

/** Sends a request and reads its JSON answer; a non-JSON answer (platform error page) becomes { error }. */
export async function callJson(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; j: Record<string, unknown> & { error?: string } }> {
  try {
    const r = await fetch(url, init);
    if (r.status === 401) window.location.href = "/login";
    const j = (await r.json().catch(() => null)) as (Record<string, unknown> & { error?: string }) | null;
    return { ok: r.ok && j !== null, status: r.status, j: j ?? { error: r.status === 504 ? "The server took too long to answer. Try again." : `Failed (${r.status}).` } };
  } catch {
    return { ok: false, status: 0, j: { error: "Couldn't reach the server. Check your connection." } };
  }
}

export interface Resource<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  /** Not asked for yet (a resource that waits until it's needed). */
  idle: boolean;
  /** Loads it again; resolves once done (errors are kept in `error`, never thrown). */
  reload: () => Promise<void>;
}

/**
 * Something the admin page loads and shares between sections. It starts loading the first time `enabled`
 * is true (right away by default) and stays loaded after that. A failed reload keeps the last good data
 * (with the error alongside), and a slower, older answer never replaces a newer one.
 */
export function useResource<T>(load: () => Promise<T>, enabled = true): Resource<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [idle, setIdle] = useState(!enabled);
  const loadRef = useRef(load);
  const seq = useRef(0);
  const started = useRef(false);
  useEffect(() => {
    loadRef.current = load;
  });
  const reload = useCallback(async () => {
    started.current = true;
    const n = ++seq.current;
    setIdle(false);
    setLoading(true);
    setError(null);
    try {
      const d = await loadRef.current();
      if (n === seq.current) setData(d);
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (enabled && !started.current) void reload();
  }, [enabled, reload]);
  return { data, error, loading, idle, reload };
}

/* ---------------- Shared shapes ---------------- */

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  avatarUrl?: string;
  createdAt: number;
  you: boolean;
  /** How many Telegram accounts and Facebook Pages they connected (they own those chats). */
  telegramAccounts?: number;
  pages?: number;
}

export interface DataInfo {
  chats: number;
  messages: number;
  files: { files: number; bytes: number };
  statsSince: number | null;
}

/** GET /api/status: AppStatus plus two extra fields that route adds. */
export type StatusInfo = AppStatus & { uploads?: "blob" | "form"; setupError?: string };

export interface Summary {
  status: Resource<StatusInfo>;
  users: Resource<AdminUser[]>;
  data: Resource<DataInfo>;
}

/* ---------------- Sections and the URL ---------------- */

export const SECTIONS = ["overview", "connections", "users", "data"] as const;
export type Section = (typeof SECTIONS)[number];

export const sectionOf = (v: string | null | undefined): Section => (SECTIONS as readonly string[]).includes(v ?? "") ? (v as Section) : "overview";

/** /admin with the section in the query (Overview is the plain /admin). The same on the server and in the browser. */
export const sectionHref = (s: Section): string => (s === "overview" ? "/admin" : `/admin?section=${s}`);

/**
 * A real link to a section. A plain click switches in place (history.pushState, which Next.js turns into a
 * useSearchParams update) without asking the server for the page again; Ctrl/⌘-click still opens a new tab.
 */
export function SectionLink({ to, className, children, current, ref, ...rest }: { to: Section; className?: string; children: React.ReactNode; current?: boolean; ref?: React.Ref<HTMLAnchorElement> } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) {
  return (
    <a
      {...rest}
      ref={ref}
      href={sectionHref(to)}
      aria-current={current ? "page" : undefined}
      className={className}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (!current) {
          window.history.pushState(null, "", sectionHref(to));
          window.scrollTo({ top: 0 });
        }
      }}
    >
      {children}
    </a>
  );
}

/* ---------------- Look ---------------- */

/** Keyboard focus ring for buttons and links. */
export const ring = "outline-none focus-visible:ring-2 focus-visible:ring-messenger/60 focus-visible:ring-offset-2";

export const input = "min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none transition placeholder:text-muted/70 focus:border-messenger focus:ring-4 focus:ring-messenger/10 disabled:bg-paper";

export const btn = {
  primary: `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl sm:min-h-10 bg-ink px-4 py-2 text-sm font-semibold text-white transition hover:bg-ink/85 disabled:opacity-40 ${ring}`,
  secondary: `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl sm:min-h-10 border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-paper disabled:opacity-40 ${ring}`,
  ghost: `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl sm:min-h-10 px-3 py-2 text-sm font-medium text-muted transition hover:bg-paper hover:text-ink disabled:opacity-40 ${ring}`,
  danger: `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl sm:min-h-10 border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-40 ${ring}`,
  dangerSolid: `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl sm:min-h-10 bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-40 ${ring}`,
};

export const card = "rounded-2xl border border-line bg-white shadow-sm";

/** green: working · amber: needs attention · red: not working · gray: not set up. */
export type Tone = "ok" | "warn" | "bad" | "off";

export const TONE: Record<Tone, { dot: string; pill: string; label: string }> = {
  ok: { dot: "bg-emerald-500", pill: "bg-emerald-50 text-emerald-700 ring-emerald-600/15", label: "Working" },
  warn: { dot: "bg-amber-500", pill: "bg-amber-50 text-amber-800 ring-amber-600/20", label: "Needs attention" },
  bad: { dot: "bg-rose-500", pill: "bg-rose-50 text-rose-700 ring-rose-600/15", label: "Not working" },
  off: { dot: "bg-gray-300", pill: "bg-gray-50 text-gray-600 ring-gray-400/25", label: "Not set up" },
};

/** A coloured dot that always comes with words (color is never the only signal). */
export function StatusPill({ tone, label, className = "" }: { tone: Tone; label?: string; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${TONE[tone].pill} ${className}`}>
      <span className={`size-1.5 rounded-full ${TONE[tone].dot}`} aria-hidden />
      {label ?? TONE[tone].label}
    </span>
  );
}

export function Dot({ tone, className = "" }: { tone: Tone; className?: string }) {
  return <span className={`inline-block size-2 shrink-0 rounded-full ${TONE[tone].dot} ${className}`} aria-hidden />;
}

export function Notice({ ok, children, onClose }: { ok: boolean; children: React.ReactNode; onClose?: () => void }) {
  return (
    <div role={ok ? "status" : "alert"} className={`flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm ${ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>
      <Icon d={ok ? paths.check : paths.alert} className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className={`-my-3 -mr-2.5 grid size-11 shrink-0 place-items-center rounded-lg opacity-70 hover:opacity-100 ${ring}`}>
          <Icon d={paths.close} className="size-4" />
        </button>
      )}
    </div>
  );
}

/** Grey placeholder bars while something loads. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`block animate-pulse rounded-md bg-gray-200/80 ${className}`} aria-hidden />;
}

/** "Loading…", or why it couldn't load with a way to try again. */
export function LoadState({ error, onRetry, rows = 3 }: { error: string | null; onRetry: () => void; rows?: number }) {
  if (!error)
    return (
      <div className={`${card} space-y-3 p-5`} role="status" aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className={`h-4 ${i % 2 ? "w-2/3" : "w-full"}`} />
        ))}
      </div>
    );
  return <ErrorLine error={error} onRetry={onRetry} />;
}

export function ErrorLine({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
      <Icon d={paths.alert} className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{error}</span>
      <button type="button" onClick={onRetry} className={`-mx-2 inline-flex min-h-11 items-center rounded-lg px-2 font-semibold underline underline-offset-2 sm:min-h-0 ${ring}`}>Try again</button>
    </div>
  );
}

/** Title and one-line description at the top of a section. */
export function SectionHeader({ title, desc, actions }: { title: string; desc?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64">
        {/* Focused (tabIndex -1) when the section changes, so keyboard and screen-reader users land on it. */}
        <h2 tabIndex={-1} data-section-heading className="text-xl font-bold tracking-tight outline-none">{title}</h2>
        {desc && <p className="mt-1 text-sm text-muted">{desc}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/* ---------------- Formatting ---------------- */

export const mb = (bytes: number) => (bytes < 1e6 ? `${Math.max(0, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(2)} GB`);

export const num = (n: number) => n.toLocaleString("en-US");

/** "just now", "5 min ago", "3 h ago", "2 days ago", or the date. */
export function ago(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(ts).toLocaleDateString();
}
