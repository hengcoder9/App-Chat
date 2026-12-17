import { admin } from "@/lib/i18n/admin";
import type { Entry, Vars } from "@/lib/i18n";
import type { StatusInfo, Tone } from "./shared";

/** The translate function (useT() in a component). */
type T = (e: Entry, vars?: Vars) => string;

/*
 * How each connection is doing, worked out from GET /api/status. Shared by the Overview cards and the
 * section menu, so both always agree.
 */

export interface Health {
  tone: Tone;
  /** Short words next to the dot. */
  label: string;
  /** One line on what to do about it, when there is something to do. */
  hint?: string;
}

/** Your own Telegram accounts (signed in with QR code / phone). */
export function telegramAccountsHealth(s: StatusInfo, t: T): Health {
  const tg = s.telegramUser;
  if (!tg.available) return { tone: "off", label: t(admin.toneOff), hint: t(admin.hintAddTgApi) };
  const accounts = tg.accounts ?? [];
  if (!accounts.length) return { tone: "off", label: t(admin.noAccounts), hint: t(admin.hintSignInTg) };
  const signedIn = accounts.filter((a) => a.connected);
  const signedOut = accounts.filter((a) => !a.connected);
  const syncing = signedIn.filter((a) => a.syncError);
  if (!signedIn.length) return { tone: "bad", label: t(admin.signedOut), hint: signedOut.find((a) => a.error)?.error ?? t(admin.hintSignInAgain) };
  if (signedOut.length) return { tone: "warn", label: t(admin.toneWarn), hint: t(admin.hintSomeSignedOut, { names: signedOut.map((a) => a.name || t(admin.anAccount)).join(", ") }) };
  if (syncing.length) return { tone: "warn", label: t(admin.syncProblem), hint: syncing[0]!.syncError };
  return { tone: "ok", label: signedIn.length === 1 ? t(admin.connected) : t(admin.nConnected, { count: signedIn.length }) };
}

/** The optional @BotFather bot. */
export function telegramBotHealth(s: StatusInfo, t: T): Health {
  const b = s.telegram;
  if (!b.configured) return { tone: "off", label: t(admin.toneOff) };
  if (!b.connected) return { tone: "bad", label: t(admin.toneBad), hint: b.error ?? t(admin.hintCheckBotToken) };
  if (b.error) return { tone: "warn", label: t(admin.toneWarn), hint: b.error };
  return { tone: "ok", label: b.mode === "webhook" ? t(admin.webhookOk) : t(admin.toneOk) };
}

/** Facebook Pages (Messenger). */
export function messengerHealth(s: StatusInfo, t: T): Health {
  const m = s.messenger;
  const pages = m.pages ?? [];
  if (!m.configured)
    return m.setup?.app
      ? { tone: "off", label: t(admin.noPages), hint: t(admin.hintConnectPage) }
      : { tone: "off", label: t(admin.toneOff), hint: t(admin.hintAddMetaApp) };
  if (!m.connected) return { tone: "bad", label: t(admin.toneBad), hint: m.error ?? t(admin.hintConnectPageAgain) };
  const notSubscribed = pages.filter((p) => p.subscribed === false || p.subscribeError);
  if (m.error) return { tone: "warn", label: t(admin.toneWarn), hint: m.error };
  if (notSubscribed.length) return { tone: "warn", label: t(admin.notReceiving), hint: `${notSubscribed.map((p) => p.name).join(", ")}: ${notSubscribed[0]!.subscribeError ?? t(admin.hintNotSubscribed)}` };
  if (pages.length && !m.setup?.verifiedAt && !m.setup?.lastEventAt) return { tone: "warn", label: t(admin.webhookNotVerified), hint: t(admin.hintWebhookNotVerified) };
  return { tone: "ok", label: t(admin.toneOk) };
}

const RANK: Record<Tone, number> = { bad: 3, warn: 2, ok: 1, off: 0 };

/** The three connections together, for the section menu and the Overview banner. */
export function connectionsSummary(s: StatusInfo, t: T): { tone: Tone; issues: number; working: number; text: string } {
  const all = [telegramAccountsHealth(s, t), telegramBotHealth(s, t), messengerHealth(s, t)];
  const issues = all.filter((h) => h.tone === "bad" || h.tone === "warn").length + (s.setupError ? 1 : 0);
  const working = all.filter((h) => h.tone === "ok").length;
  const worst = all.reduce<Tone>((w, h) => (RANK[h.tone] > RANK[w] ? h.tone : w), "off");
  const tone: Tone = s.setupError && RANK[worst] < RANK.warn ? "warn" : worst;
  const text = issues ? t(issues === 1 ? admin.needsAttentionOne : admin.needAttentionMany, { count: issues }) : working ? t(admin.nOf3Working, { count: working }) : t(admin.toneOff);
  return { tone, issues, working, text };
}
