import type { StatusInfo, Tone } from "./shared";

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
export function telegramAccountsHealth(s: StatusInfo): Health {
  const t = s.telegramUser;
  if (!t.available) return { tone: "off", label: "Not set up", hint: "Add the Telegram API ID and API hash in Connections." };
  const accounts = t.accounts ?? [];
  if (!accounts.length) return { tone: "off", label: "No accounts", hint: "Sign in a Telegram account in Settings." };
  const signedIn = accounts.filter((a) => a.connected);
  const signedOut = accounts.filter((a) => !a.connected);
  const syncing = signedIn.filter((a) => a.syncError);
  if (!signedIn.length) return { tone: "bad", label: "Signed out", hint: signedOut.find((a) => a.error)?.error ?? "Sign in again in Settings." };
  if (signedOut.length) return { tone: "warn", label: "Needs attention", hint: `${signedOut.map((a) => a.name || "An account").join(", ")}: signed out. Sign in again in Settings.` };
  if (syncing.length) return { tone: "warn", label: "Sync problem", hint: syncing[0]!.syncError };
  return { tone: "ok", label: signedIn.length === 1 ? "Connected" : `${signedIn.length} connected` };
}

/** The optional @BotFather bot. */
export function telegramBotHealth(s: StatusInfo): Health {
  const b = s.telegram;
  if (!b.configured) return { tone: "off", label: "Not set up" };
  if (!b.connected) return { tone: "bad", label: "Not working", hint: b.error ?? "Check the bot token in Connections." };
  if (b.error) return { tone: "warn", label: "Needs attention", hint: b.error };
  return { tone: "ok", label: b.mode === "webhook" ? "Webhook OK" : "Working" };
}

/** Facebook Pages (Messenger). */
export function messengerHealth(s: StatusInfo): Health {
  const m = s.messenger;
  const pages = m.pages ?? [];
  if (!m.configured)
    return m.setup?.app
      ? { tone: "off", label: "No Pages", hint: "Connect a Page with “Continue with Facebook” in Settings." }
      : { tone: "off", label: "Not set up", hint: "Add the Meta App ID and App secret in Connections." };
  if (!m.connected) return { tone: "bad", label: "Not working", hint: m.error ?? "Connect the Page again in Settings." };
  const notSubscribed = pages.filter((p) => p.subscribed === false || p.subscribeError);
  if (m.error) return { tone: "warn", label: "Needs attention", hint: m.error };
  if (notSubscribed.length) return { tone: "warn", label: "Not receiving", hint: `${notSubscribed.map((p) => p.name).join(", ")}: ${notSubscribed[0]!.subscribeError ?? "not subscribed to this app's webhook."}` };
  if (pages.length && !m.setup?.verifiedAt && !m.setup?.lastEventAt) return { tone: "warn", label: "Webhook not verified", hint: "Meta hasn't verified the webhook yet: add the callback URL and verify token in your Meta app." };
  return { tone: "ok", label: "Working" };
}

const RANK: Record<Tone, number> = { bad: 3, warn: 2, ok: 1, off: 0 };

/** The three connections together, for the section menu and the Overview banner. */
export function connectionsSummary(s: StatusInfo): { tone: Tone; issues: number; working: number; text: string } {
  const all = [telegramAccountsHealth(s), telegramBotHealth(s), messengerHealth(s)];
  const issues = all.filter((h) => h.tone === "bad" || h.tone === "warn").length + (s.setupError ? 1 : 0);
  const working = all.filter((h) => h.tone === "ok").length;
  const worst = all.reduce<Tone>((w, h) => (RANK[h.tone] > RANK[w] ? h.tone : w), "off");
  const tone: Tone = s.setupError && RANK[worst] < RANK.warn ? "warn" : worst;
  const text = issues ? `${issues} need${issues === 1 ? "s" : ""} attention` : working ? `${working} of 3 working` : "Not set up";
  return { tone, issues, working, text };
}
