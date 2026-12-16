import { getMeta, listConversations, messagesSince } from "./store";

/** Meta key: when "Reset dashboard stats" was used (Admin → Data). Messages before it are not counted. */
export const STATS_SINCE_KEY = "stats.since";
import type { Conversation, Message, Platform } from "./types";

export interface StatsQuery {
  days: number;
  platform: Platform | "all";
  includeSamples: boolean;
  /** Viewer's UTC offset in minutes (as returned by Date.getTimezoneOffset). */
  tzOffset: number;
  /** Only these chats count (the viewer's, see lib/ownership.ts; for admins maybe one member's). */
  visible: (c: Conversation) => boolean;
}

export interface Totals {
  received: number;
  sent: number;
  failed: number;
  activeChats: number;
  /** Median minutes from a customer's message to your next reply. */
  medianReplyMin: number | null;
  /** Share of chats with an incoming message in the period that got a reply. */
  replyRate: number | null;
}

export interface Stats {
  range: { from: number; to: number; days: number };
  /** Set when the stats were reset on /admin: nothing before this time is counted. */
  countingSince?: number;
  totals: Totals;
  previous: Totals;
  unreadNow: number;
  hasSamples: boolean;
  daily: { date: string; messenger: { in: number; out: number }; telegram: { in: number; out: number } }[];
  /** [weekday 0=Mon..6=Sun][hour 0..23] message counts. */
  heat: number[][];
  top: { id: string; title: string; platform: Platform; received: number; sent: number; lastAt: number; sample: boolean }[];
  /** Admins only, with two or more: the people who own chats, for the member filter (?owner=). */
  owners?: { id: string; name: string }[];
}

const DAY = 86_400_000;

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Totals for one time window. */
function totalsFor(chats: { msgs: Message[] }[], from: number, to: number): Totals {
  let received = 0, sent = 0, failed = 0, active = 0, chatsWithIn = 0, chatsReplied = 0;
  const replyTimes: number[] = [];

  for (const { msgs } of chats) {
    let any = false, hadIn = false, replied = false;
    let waitingSince: number | null = null; // first unanswered incoming message
    for (const m of msgs) {
      if (m.direction === "in") {
        if (waitingSince === null) waitingSince = m.at;
      } else if (m.status !== "failed" && m.status !== "sending") {
        if (waitingSince !== null && waitingSince >= from && waitingSince < to) {
          replyTimes.push((m.at - waitingSince) / 60_000);
          replied = true;
        }
        waitingSince = null;
      }
      if (m.at < from || m.at >= to) continue;
      any = true;
      if (m.direction === "in") {
        received++;
        hadIn = true;
      } else if (m.status === "failed") failed++;
      else sent++;
    }
    if (any) active++;
    if (hadIn) {
      chatsWithIn++;
      if (replied) chatsReplied++;
    }
  }
  return {
    received,
    sent,
    failed,
    activeChats: active,
    medianReplyMin: median(replyTimes),
    replyRate: chatsWithIn ? chatsReplied / chatsWithIn : null,
  };
}

export async function computeStats(q: StatsQuery): Promise<Stats> {
  const days = Math.min(Math.max(Math.round(q.days), 1), 365);
  const shift = -q.tzOffset * 60_000; // UTC → viewer's local time
  const now = Date.now();
  // Window = the last `days` local calendar days, including today.
  const localToday = Math.floor((now + shift) / DAY) * DAY;
  const from = localToday - (days - 1) * DAY - shift;
  const to = now + 1;
  const prevFrom = from - days * DAY;

  const [everything, older, sinceRaw] = await Promise.all([listConversations(), messagesSince(prevFrom), getMeta(STATS_SINCE_KEY)]);
  const all = everything.filter(q.visible);
  // Stats were reset on /admin: count only what came after.
  const since = Number(sinceRaw ?? 0) || 0;
  const recent = since ? older.filter((m) => m.at >= since) : older;
  const hasSamples = all.some((c) => c.demo);
  // "Saved Messages" is your own notes chat on Telegram, not a conversation with anyone.
  const isSelfChat = (c: (typeof all)[number]) => c.source === "user" && c.subtitle === "Your cloud chat";
  const convs = all.filter((c) => (q.platform === "all" || c.platform === q.platform) && (q.includeSamples || !c.demo) && !isSelfChat(c));
  // Only messages from the start of the previous period on: both periods need nothing older.
  // (A customer message still unanswered from before then no longer counts toward reply time.)
  const byConv = new Map<string, Message[]>();
  for (const m of recent) {
    const list = byConv.get(m.conversationId);
    if (list) list.push(m);
    else byConv.set(m.conversationId, [m]);
  }
  const chats = convs.map((c) => ({ c, msgs: (byConv.get(c.id) ?? []).sort((a, b) => a.at - b.at) }));

  const daily: Stats["daily"] = Array.from({ length: days }, (_, i) => ({
    date: new Date(localToday - (days - 1 - i) * DAY).toISOString().slice(0, 10),
    messenger: { in: 0, out: 0 },
    telegram: { in: 0, out: 0 },
  }));
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const top: Stats["top"] = [];

  for (const { c, msgs } of chats) {
    let received = 0, sent = 0;
    for (const m of msgs) {
      if (m.at < from || m.at >= to || m.status === "failed") continue;
      const local = m.at + shift;
      const idx = Math.floor((local - localToday) / DAY) + days - 1;
      const bucket = daily[idx];
      if (bucket) bucket[m.platform][m.direction]++;
      const d = new Date(local);
      heat[(d.getUTCDay() + 6) % 7][d.getUTCHours()]++;
      if (m.direction === "in") received++;
      else sent++;
    }
    if (received + sent) top.push({ id: c.id, title: c.title, platform: c.platform, received, sent, lastAt: c.lastAt, sample: Boolean(c.demo) });
  }
  top.sort((a, b) => b.received + b.sent - (a.received + a.sent) || b.lastAt - a.lastAt);

  return {
    range: { from, to, days },
    countingSince: since || undefined,
    totals: totalsFor(chats, from, to),
    previous: totalsFor(chats, prevFrom, from),
    unreadNow: convs.reduce((n, c) => n + c.unread, 0),
    hasSamples,
    daily,
    heat,
    top: top.slice(0, 8),
  };
}
