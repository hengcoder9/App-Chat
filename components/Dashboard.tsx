"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Stats, Totals } from "@/lib/stats";
import type { Platform } from "@/lib/types";
import { Icon, PlatformIcon, paths, platformName } from "./icons";
import { useBlockFileDrop } from "./useBlockFileDrop";
import { useLang, useT } from "./LanguageProvider";
import { formatDate, formatNumber, type Entry, type Lang } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import { dashboard as ds } from "@/lib/i18n/dashboard";

type T = ReturnType<typeof useT>;

/* Series colours = the platform colours used everywhere else in the app (validated as a CVD-safe pair). */
const SERIES: { key: Platform; color: string }[] = [
  { key: "messenger", color: "#0866ff" },
  { key: "telegram", color: "#229ed9" },
];
/* One-hue sequential ramp (light → dark) for the heatmap. Classes; reversed in dark mode so busier still reads stronger. */
const RAMP = ["bg-[#cce3fd] dark:bg-[#0e3d7e]", "bg-[#9dc8f7] dark:bg-[#1757ac]", "bg-[#6aabf1] dark:bg-[#2370cd]", "bg-[#338ced]", "bg-[#2370cd] dark:bg-[#6aabf1]", "bg-[#1757ac] dark:bg-[#9dc8f7]", "bg-[#0e3d7e] dark:bg-[#cce3fd]"];
/* Empty heatmap cells and chart grid lines: classes (not hex), so they switch in dark mode. */
const EMPTY_CELL = "bg-[#f1f3f5] dark:bg-line";
const GRID = "stroke-[#eceef1] dark:stroke-line";
/** Heatmap row labels (narrow column) and the weekday names used in tooltips, Monday first. */
const DAYS_SHORT: Entry[] = [ds.dayMonShort, ds.dayTueShort, ds.dayWedShort, ds.dayThuShort, ds.dayFriShort, ds.daySatShort, ds.daySunShort];
const DAYS: Entry[] = [ds.dayMon, ds.dayTue, ds.dayWed, ds.dayThu, ds.dayFri, ds.daySat, ds.daySun];

type Period = 7 | 30 | 90;
type PlatformFilter = Platform | "all";

const pct = (x: number) => `${Math.round(x * 100)}%`;
function duration(t: T, min: number | null) {
  if (min === null) return "–";
  if (min < 1) return t(ds.lessThanMin);
  if (min < 60) return t(ds.minutes, { n: Math.round(min) });
  if (min < 1440) return t(ds.hours, { n: (min / 60).toFixed(min < 600 ? 1 : 0) });
  return t(ds.daysShort, { n: (min / 1440).toFixed(1) });
}
const shortDate = (lang: Lang, iso: string) => formatDate(lang, new Date(`${iso}T00:00:00`), { day: "numeric", month: "short" });
const longDate = (lang: Lang, iso: string) => formatDate(lang, new Date(`${iso}T00:00:00`), { weekday: "short", day: "numeric", month: "short" });

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export default function Dashboard() {
  const [days, setDays] = useState<Period>(30);
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [samples, setSamples] = useState(true);
  /** Admins, when chats belong to more than one person: only this person's chats ("" = everyone's). */
  const [owner, setOwner] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const t = useT();
  useBlockFileDrop();

  /** Number of the latest request: only its answer is shown (an older one may arrive later). */
  const reqRef = useRef(0);

  /** quiet: a background refresh, which doesn't dim the page. */
  const load = useCallback(
    async (quiet = false) => {
      const id = ++reqRef.current;
      if (!quiet) setLoading(true);
      try {
        const q = new URLSearchParams({ days: String(days), platform, samples: samples ? "1" : "0", tz: String(new Date().getTimezoneOffset()) });
        if (owner) q.set("owner", owner);
        const r = await fetch(`/api/stats?${q}`);
        if (r.status === 401) return void (window.location.href = "/login");
        // The member's plan ended while the page was open: the page shows the plans instead.
        if (r.status === 402) return void window.location.reload();
        if (!r.ok) return;
        const s = (await r.json()) as Stats;
        if (id === reqRef.current) {
          setStats(s);
          // The person picked no longer owns anything (or was removed): back to everyone, which reloads.
          if (owner && !s.owners?.some((o) => o.id === owner)) setOwner("");
        }
      } catch {
        // Keep showing the last numbers; the next refresh tries again.
      } finally {
        if (id === reqRef.current) setLoading(false);
      }
    },
    [days, platform, samples, owner],
  );

  useEffect(() => void load(), [load]);

  // The refresh loop below always uses the current filters without restarting.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // Refresh when something changes (the inbox's update feed is checked every few seconds, or held open
  // until a change where the server supports it), and every 30 s anyway.
  useEffect(() => {
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let cursor: number | null = null;
    let failures = 0;
    let lastRefresh = Date.now();
    /** The server holds /api/updates?wait=1 until something changes (from /api/status). */
    let canWait = false;
    /**
     * The last held request came back at once with nothing (or with "reset", e.g. two server processes
     * answering in turn): don't ask again right away.
     */
    let quickEmpty = false;
    /** The updates request in flight (so it can be ended early), and whether it is a held one. */
    let current: { abort: AbortController; wait: boolean } | undefined;
    /** We ended the request in flight ourselves: not a failure. */
    let cutShort = false;
    /** Asked to check again as soon as the one running finishes. */
    let again = false;
    const aborter = new AbortController();
    const visible = () => document.visibilityState === "visible";
    void fetch("/api/status", { signal: aborter.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ updates?: "wait" | "poll" }>) : null))
      .then((s) => {
        canWait = s?.updates === "wait";
      })
      .catch(() => {});

    // At most one stats reload per 800 ms, however often changes come (held answers can come every few
    // hundred ms in a busy chat, and a debounce reset by each one would never fire).
    const refresh = () => {
      if (debounce) return;
      debounce = setTimeout(() => {
        debounce = undefined;
        lastRefresh = Date.now();
        void loadRef.current(true);
      }, 800);
    };

    async function tick() {
      if (running || stopped) return;
      running = true;
      clearTimeout(timer);
      try {
        const q = new URLSearchParams();
        if (cursor !== null) q.set("since", String(cursor));
        if (visible()) q.set("visible", "1");
        const wait = canWait && visible() && cursor !== null;
        if (wait) q.set("wait", "1");
        const qs = q.toString();
        const started = Date.now();
        const c = { abort: new AbortController(), wait };
        current = c;
        // A connection that died quietly would otherwise hang until the browser gives up (the server holds 25 s at most).
        const timeout = setTimeout(() => c.abort.abort(), wait ? 35_000 : 20_000);
        try {
          const r = await fetch(`/api/updates${qs ? `?${qs}` : ""}`, { cache: "no-store", signal: c.abort.signal });
          if (r.status === 401) return void (window.location.href = "/login");
          if (r.status === 402) return void window.location.reload();
          if (!r.ok) throw new Error(`Updates failed (${r.status})`);
          const u = (await r.json()) as { cursor: number; reset?: boolean; events?: unknown[] };
          const changed = cursor !== null && (u.reset || (u.events?.length ?? 0) > 0);
          quickEmpty = wait && (Boolean(u.reset) || (!changed && Date.now() - started < 1000));
          cursor = u.cursor;
          failures = 0;
          if (changed) refresh();
        } finally {
          clearTimeout(timeout);
          if (current === c) current = undefined;
        }
      } catch {
        quickEmpty = false;
        // Ended by us (tab hidden, or a fresh one asked for): not a failure.
        if (!cutShort) failures++;
      } finally {
        running = false;
        cutShort = false;
        if (!stopped) {
          if (visible() && Date.now() - lastRefresh >= 30_000) refresh();
          // Each check is a serverless call; the dashboard needn't be as quick as the inbox. A held
          // request already waited for a change, so the next one goes out right away.
          const base = visible() ? 10_000 : 60_000;
          const next = again ? 0 : canWait && visible() && !quickEmpty ? 300 : base;
          again = false;
          timer = setTimeout(() => void tick(), failures && next ? Math.min(60_000, base * 2 ** Math.min(failures, 4)) : next);
        }
      }
    }

    /** Ends the request in flight now (it isn't counted as a failure). */
    const cut = () => {
      if (!current) return;
      cutShort = true;
      current.abort.abort();
    };
    // Back on the tab: check now. A request still in flight may be on a connection that died meanwhile,
    // so it is replaced by a fresh one. A held request is no use to a hidden tab: ended.
    const wake = () => {
      if (!visible()) {
        if (current?.wait) cut();
        return;
      }
      if (running) {
        again = true;
        cut();
      } else void tick();
    };
    void tick();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(debounce);
      aborter.abort();
      current?.abort.abort();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, []);

  const series = platform === "all" ? SERIES : SERIES.filter((s) => s.key === platform);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <Link href="/" className="rounded-lg p-1.5 text-muted hover:bg-paper sm:hidden" aria-label={t(ds.backToInbox)}><Icon d={paths.back} /></Link>
          <h1 className="mr-auto text-lg font-bold tracking-tight">{t(ds.title)}</h1>

          {/* One filter row scopes everything below. */}
          <Segmented label={t(ds.period)} value={days} onChange={(v) => setDays(v as Period)} options={([7, 30, 90] as const).map((n): [Period, string] => [n, t(ds.nDays, { count: n })])} />
          <Segmented label={t(ds.platform)} value={platform} onChange={(v) => setPlatform(v as PlatformFilter)} options={[["all", t(ds.all)], ["messenger", "Messenger"], ["telegram", "Telegram"]]} />
          {/* The server lists the people only for admins, and only when chats belong to more than one. */}
          {stats?.owners && (
            <div className="max-w-full overflow-x-auto [scrollbar-width:none]">
              <Segmented label={t(ds.member)} value={owner} onChange={setOwner} options={[["", t(ds.everyone)], ...stats.owners.map((o): [string, string] => [o.id, o.name])]} />
            </div>
          )}
          {stats?.hasSamples && (
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={samples} onChange={(e) => setSamples(e.target.checked)} className="accent-ink" />
              {t(ds.includeSamples)}
            </label>
          )}
        </div>
      </header>

      <main className={`mx-auto max-w-6xl space-y-5 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] transition-opacity ${loading && stats ? "opacity-60" : ""}`}>
        {!stats ? (
          <p className="text-sm text-muted">{t(common.loading)}</p>
        ) : (
          <>
            <Kpis stats={stats} />
            <Card title={t(ds.messagesPerDay)} subtitle={t(ds.messagesPerDaySub, { days: stats.range.days })}>
              <DailyChart stats={stats} series={series} />
            </Card>
            <div className="grid gap-5 lg:grid-cols-5">
              <Card className="lg:col-span-3" title={t(ds.busiestTimes)} subtitle={t(ds.busiestTimesSub)}>
                <Heatmap heat={stats.heat} />
              </Card>
              <Card className="lg:col-span-2" title={t(ds.mostActiveChats)} subtitle={t(ds.mostActiveChatsSub, { days: stats.range.days })}>
                <TopChats top={stats.top} />
              </Card>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/* ---------------- filters & layout ---------------- */

function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg bg-paper p-0.5 text-xs">
      {options.map(([v, text]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`shrink-0 rounded-md px-2.5 py-1.5 font-medium whitespace-nowrap transition ${value === v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Card({ title, subtitle, className = "", action, children }: { title: string; subtitle?: string; className?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    // min-w-0: in a grid, wide content (the heatmap) scrolls inside the card instead of widening the page.
    <section className={`min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5 ${className}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/* ---------------- KPI tiles ---------------- */

function Kpis({ stats }: { stats: Stats }) {
  const tr = useT();
  const { lang } = useLang();
  const nf = (n: number) => formatNumber(lang, n);
  const { totals: t, previous: p, range } = stats;
  const vs = tr(ds.vsPrevious, { days: range.days });
  const tiles: { key: string; label: string; value: string; delta?: string; hint: string }[] = [
    { key: "received", label: tr(ds.received), value: nf(t.received), delta: change(tr, t.received, p.received), hint: vs },
    { key: "sent", label: tr(ds.sent), value: nf(t.sent), delta: change(tr, t.sent, p.sent), hint: t.failed ? tr(ds.failedToSend, { count: nf(t.failed) }) : vs },
    { key: "active", label: tr(ds.activeChats), value: nf(t.activeChats), delta: change(tr, t.activeChats, p.activeChats), hint: vs },
    { key: "reply-time", label: tr(ds.medianReplyTime), value: duration(tr, t.medianReplyMin), delta: t.medianReplyMin !== null && p.medianReplyMin !== null ? tr(ds.was, { value: duration(tr, p.medianReplyMin) }) : undefined, hint: tr(ds.replyTimeHint) },
    { key: "reply-rate", label: tr(ds.replyRate), value: t.replyRate === null ? "–" : pct(t.replyRate), delta: t.replyRate !== null && p.replyRate !== null ? tr(ds.was, { value: pct(p.replyRate) }) : undefined, hint: tr(ds.replyRateHint) },
    { key: "unread", label: tr(ds.unreadNow), value: nf(stats.unreadNow), hint: tr(ds.unreadHint) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {tiles.map((k) => (
        <div key={k.key} className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
          <div className="text-xs font-medium text-muted">{k.label}</div>
          <div className="mt-1 text-[28px] leading-tight font-semibold tracking-tight">{k.value}</div>
          {k.delta && <div className="mt-0.5 text-xs font-medium text-ink/80">{k.delta}</div>}
          <div className="mt-0.5 text-[11px] text-muted">{k.hint}</div>
        </div>
      ))}
    </div>
  );
}

function change(t: T, now: number, before: number) {
  if (!before) return now ? t(ds.newThisPeriod) : undefined;
  const d = (now - before) / before;
  if (Math.abs(d) < 0.005) return t(ds.noChange);
  return `${d > 0 ? "▲" : "▼"} ${Math.abs(Math.round(d * 100))}%`;
}

/* ---------------- Messages per day: stacked bars ---------------- */

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/** Rect with rounded top corners only (data end), square at the baseline. */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function DailyChart({ stats, series }: { stats: Stats; series: typeof SERIES }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const t = useT();
  const { lang } = useLang();
  const nf = (n: number) => formatNumber(lang, n);

  const rows = useMemo(
    () => stats.daily.map((d) => ({ ...d, values: series.map((s) => d[s.key].in + d[s.key].out), total: series.reduce((n, s) => n + d[s.key].in + d[s.key].out, 0) })),
    [stats.daily, series],
  );
  const seriesTotals = series.map((s, i) => rows.reduce((n, r) => n + r.values[i], 0));
  const max = niceMax(Math.max(1, ...rows.map((r) => r.total)));

  const H = 220, AXIS = 24, LEFT = 36, TOP = 10, RIGHT = 12;
  const plotW = Math.max(0, width - LEFT - RIGHT);
  const band = rows.length ? plotW / rows.length : 0;
  const barW = Math.max(2, Math.min(28, band * 0.68));
  const y = (v: number) => TOP + (H - TOP) - (v / max) * (H - TOP);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const labelEvery = Math.ceil(rows.length / Math.max(2, Math.floor(plotW / 64)));
  const empty = rows.every((r) => r.total === 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {series.length > 1 ? (
          <ul className="flex flex-wrap gap-4 text-xs" aria-label={t(ds.legend)}>
            {series.map((s, i) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: s.color }} />
                <span className="font-medium">{platformName(s.key)}</span>
                <span className="text-muted tabular-nums">{nf(seriesTotals[i])}</span>
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <button onClick={() => setTable((t) => !t)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-muted hover:bg-paper hover:text-ink">
          {table ? t(ds.showChart) : t(ds.showAsTable)}
        </button>
      </div>

      {table ? (
        <div className="scroll-thin max-h-80 overflow-auto rounded-lg border border-line">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{t(ds.date)}</th>
                {series.map((s) => (
                  <th key={s.key} colSpan={2} className="px-3 py-2 font-medium">{t(ds.inOutHeader, { platform: platformName(s.key) })}</th>
                ))}
                <th className="px-3 py-2 text-right font-medium">{t(ds.total)}</th>
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.date} className="border-t border-line">
                  <td className="px-3 py-1.5">{longDate(lang, r.date)}</td>
                  {series.map((s) => (
                    <td key={s.key} colSpan={2} className="px-3 py-1.5">{r[s.key].in} / {r[s.key].out}</td>
                  ))}
                  <td className="px-3 py-1.5 text-right font-medium">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative" style={{ height: H + AXIS }} onMouseLeave={() => setHover(null)}>
          {width > 0 && (
            <svg width={width} height={H + AXIS} role="img" aria-label={t(ds.chartAria, { list: series.map((s, i) => `${platformName(s.key)} ${seriesTotals[i]}`).join(", ") })}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={LEFT} x2={width - RIGHT} y1={y(t) + 0.5} y2={y(t) + 0.5} className={GRID} />
                  <text x={LEFT - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[10px] tabular-nums">{nf(t)}</text>
                </g>
              ))}
              {rows.map((r, i) => {
                const x = LEFT + i * band + (band - barW) / 2;
                let acc = 0;
                const last = r.values.reduce((li, v, k) => (v > 0 ? k : li), -1);
                return (
                  <g key={r.date} opacity={hover === null || hover === i ? 1 : 0.45}>
                    {r.values.map((v, k) => {
                      if (!v) return null;
                      const below = acc;
                      acc += v;
                      const top = y(acc);
                      // 2px surface gap between a segment and the one under it
                      const bottom = y(below) - (below > 0 ? 2 : 0);
                      const h = Math.max(1, bottom - top);
                      return k === last ? (
                        <path key={k} d={topRounded(x, top, barW, h, 4)} fill={series[k].color} />
                      ) : (
                        <rect key={k} x={x} y={top} width={barW} height={h} fill={series[k].color} />
                      );
                    })}
                    {i % labelEvery === (rows.length - 1) % labelEvery && (
                      <text x={LEFT + i * band + band / 2} y={H + 16} textAnchor={i === rows.length - 1 ? "end" : "middle"} dx={i === rows.length - 1 ? band / 2 : 0} className="fill-muted text-[10px]">{shortDate(lang, r.date)}</text>
                    )}
                    {/* Hit area: the whole column, keyboard-focusable */}
                    <rect
                      x={LEFT + i * band} y={TOP} width={band} height={H - TOP} fill="transparent" tabIndex={0}
                      aria-label={t(ds.dayAria, { date: longDate(lang, r.date), count: r.total })}
                      onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                      className="outline-none"
                    />
                  </g>
                );
              })}
              <line x1={LEFT} x2={width - RIGHT} y1={H + 0.5} y2={H + 0.5} className="stroke-[#d5d9de] dark:stroke-muted/40" />
            </svg>
          )}
          {empty && <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted">{t(ds.noMessages)}</p>}
          {hover !== null && rows[hover] && (
            <div
              className="pointer-events-none absolute top-2 z-10 w-48 rounded-xl border border-line bg-surface p-3 text-xs shadow-lg"
              style={{ left: Math.min(Math.max(0, LEFT + hover * band + band / 2 - 96), Math.max(0, width - 192)) }}
            >
              <div className="mb-1.5 font-semibold">{longDate(lang, rows[hover].date)}</div>
              {series.map((s) => (
                <div key={s.key} className="flex items-center gap-1.5 py-0.5">
                  <span className="size-2 rounded-sm" style={{ background: s.color }} />
                  <span className="flex-1">{platformName(s.key)}</span>
                  <span className="text-muted tabular-nums">{t(ds.inOutTooltip, { in: rows[hover][s.key].in, out: rows[hover][s.key].out })}</span>
                </div>
              ))}
              <div className="mt-1.5 flex justify-between border-t border-line pt-1.5 font-medium">
                <span>{t(ds.total)}</span>
                <span className="tabular-nums">{rows[hover].total}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- Busiest times: heatmap ---------------- */

function Heatmap({ heat }: { heat: number[][] }) {
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const t = useT();
  const max = Math.max(0, ...heat.flat());
  const color = (v: number) => (v === 0 ? EMPTY_CELL : RAMP[Math.min(RAMP.length - 1, Math.floor((v / max) * RAMP.length - 1e-9))]);
  const busiest = heat
    .flatMap((row, d) => row.map((v, h) => ({ d, h, v })))
    .filter((c) => c.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);
  const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

  return (
    <div>
      <div className="relative overflow-x-auto pb-1" onMouseLeave={() => setHover(null)}>
        <div className="grid min-w-[520px] gap-[2px]" style={{ gridTemplateColumns: "32px repeat(24, minmax(0, 1fr))" }}>
          {heat.map((row, d) => (
            <div key={d} className="contents">
              <div className="pr-1 text-right text-[10px] leading-[18px] text-muted">{t(DAYS_SHORT[d])}</div>
              {row.map((v, h) => (
                <div
                  key={h}
                  tabIndex={0}
                  aria-label={`${t(DAYS[d])} ${hourLabel(h)}: ${t(ds.nMessages, { count: v })}`}
                  onMouseEnter={() => setHover({ d, h })}
                  onFocus={() => setHover({ d, h })}
                  className={`h-[18px] rounded-[3px] outline-none ${hover && (hover.d !== d || hover.h !== h) ? "opacity-80" : ""} focus:ring-2 focus:ring-ink ${color(v)}`}
                />
              ))}
            </div>
          ))}
          <div />
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="text-center text-[10px] text-muted">{h % 3 === 0 ? h : ""}</div>
          ))}
        </div>
        {hover && (
          <div className="pointer-events-none absolute top-0 right-0 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-md">
            <b>{t(DAYS[hover.d])} {hourLabel(hover.h)}–{hourLabel((hover.h + 1) % 24)}</b> · {t(ds.nMessages, { count: heat[hover.d][hover.h] })}
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <div className="flex items-center gap-1.5" aria-label={t(ds.colourScale)}>
          {t(ds.fewer)}
          <span className={`size-3 rounded-[3px] ${EMPTY_CELL}`} />
          {RAMP.map((c) => <span key={c} className={`size-3 rounded-[3px] ${c}`} />)}
          {t(ds.more)}
        </div>
        {busiest.length > 0 && (
          <p>
            {t(ds.busiest)}{" "}
            {busiest.map((b, i) => (
              <span key={i} className="text-ink">
                {i > 0 && ", "}
                {t(DAYS[b.d])} {hourLabel(b.h)} ({b.v})
              </span>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------------- Top chats ---------------- */

function TopChats({ top }: { top: Stats["top"] }) {
  const t = useT();
  if (!top.length) return <p className="py-8 text-center text-sm text-muted">{t(ds.noMessages)}</p>;
  const max = Math.max(...top.map((c) => c.received + c.sent));
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted">
        <tr>
          <th className="pb-2 font-medium">{t(ds.chat)}</th>
          <th className="pb-2 text-right font-medium">{t(ds.inCol)}</th>
          <th className="pb-2 text-right font-medium">{t(ds.outCol)}</th>
        </tr>
      </thead>
      <tbody>
        {top.map((c) => (
          <tr key={c.id} className="border-t border-line">
            <td className="py-2 pr-2">
              <Link href={`/?chat=${encodeURIComponent(c.id)}`} className="group flex min-w-0 items-center gap-2">
                <PlatformIcon platform={c.platform} className={`size-4 shrink-0 ${c.platform === "telegram" ? "text-telegram" : "text-messenger"}`} />
                <span className="truncate font-medium group-hover:underline">{c.title}</span>
                {c.sample && <span className="shrink-0 text-[10px] text-muted">{t(ds.sample)}</span>}
              </Link>
              <div className="mt-1 h-1 rounded-full bg-paper">
                <div className="h-1 rounded-full bg-ink/70" style={{ width: `${((c.received + c.sent) / max) * 100}%` }} />
              </div>
            </td>
            <td className="py-2 text-right tabular-nums">{c.received}</td>
            <td className="py-2 text-right tabular-nums">{c.sent}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
