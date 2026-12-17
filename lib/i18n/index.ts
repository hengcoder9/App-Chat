/**
 * Chating i18n: English ("en") and Khmer ("km"). No server imports here: safe on client and server.
 *
 * HOWTO
 * -----
 * 1. Add a string: put it in the namespace file for your area (lib/i18n/<ns>.ts), e.g.
 *      export const inbox = {
 *        send: { en: "Send", km: "ផ្ញើ" },
 *        newFrom: { en: "New message from {name}", km: "សារថ្មីពី {name}" },
 *      } as const;
 *    Keys are camelCase. Every entry has `en`; give `km` too (a missing `km` falls back to English).
 *    Keep brand names (Chating, Telegram, Facebook, Messenger, ABA, KHQR, AnajakPay, Bakong, Vercel,
 *    MongoDB) and technical tokens (env var names, URLs, code, file names) as they are. Western digits.
 *
 * 2. Client components ("use client"):
 *      import { useT } from "@/components/LanguageProvider";
 *      import { inbox } from "@/lib/i18n/inbox";
 *      const t = useT();
 *      <button>{t(inbox.send)}</button>
 *      t(inbox.newFrom, { name: c.name })
 *    useLang() gives { lang, setLang } (e.g. for formatDate below or the language switch).
 *    Module-level constants (arrays of labels etc.) must store the ENTRY, not a string, and call
 *    t(entry) at render time.
 *
 * 3. Server components, route handlers and lib/* code (request-scoped: reads the chating_lang cookie):
 *      import { trs, getLang } from "@/lib/i18n/server-lang";
 *      import { server } from "@/lib/i18n/server";
 *      return Response.json({ error: await trs(server.wrongPassword) }, { status: 401 });
 *    Outside a request (background jobs, webhooks without cookies) getLang() returns "en".
 *    In synchronous code: const lang = await getLang(); then tr(lang, entry, vars) as often as needed.
 *
 * 4. Placeholders: "{name}" in the text, filled from vars: t(e, { name: "Dara", count: 3 }).
 *    Unknown placeholders are left as they are. Values may be strings or numbers (numbers are NOT
 *    locale-formatted: use formatNumber first if you want 1,234).
 *
 * 5. Plurals: separate keys, pick in code:
 *      chatsOne: { en: "{count} chat", km: "{count} ការសន្ទនា" },
 *      chatsMany: { en: "{count} chats", km: "{count} ការសន្ទនា" },
 *      t(n === 1 ? ns.chatsOne : ns.chatsMany, { count: n })
 *
 * 6. Rich text (bold, links, <code>): split into pieces, e.g. entries `before`/`after` around a
 *    <b>{name}</b>, or keep the JSX and translate each text run. Don't build HTML strings.
 *
 * 7. Dates and numbers: formatDate(lang, date, options, enLocale?) / formatNumber(lang, n, options, enLocale?).
 *    Khmer uses "km-KH" (Western digits); English uses the enLocale you pass ("en-GB", "en-US"),
 *    i.e. whatever the code used before; leave it out where the code used [] / undefined (the browser's).
 *      formatDate(lang, ts, { day: "numeric", month: "short", year: "numeric" }, "en-GB")
 *      formatDate(lang, ts, { hour: "2-digit", minute: "2-digit" })   // a time
 *      formatNumber(lang, 1234, undefined, "en-US")
 *    Prices stay "$5" in both languages.
 *
 * 8. Text that is stored or shared (lib/platforms/* errors and status notes, media labels such as
 *    "📷 Photo"): the lib code keeps the English `en` of an entry (lib/i18n/platform.ts, media.ts) and
 *    whoever shows it translates it: trPlatform(lang, text) in routes, mediaLabel(lang, text) in the UI.
 */

export type Lang = "en" | "km";
export const LANGS: readonly Lang[] = ["en", "km"] as const;
export const DEFAULT_LANG: Lang = "en";
/** Cookie that keeps the choice (1 year, path /, SameSite=Lax), readable by server and client. */
export const LANG_COOKIE = "chating_lang";
export const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
/** How each language names itself (for the switch). */
export const LANG_NAMES: Record<Lang, string> = { en: "English", km: "ខ្មែរ" };
/** The locale used for dates and numbers in Khmer. */
export const KM_LOCALE = "km-KH";

/** One translatable string. `km` may be missing while a namespace is being filled (falls back to `en`). */
export type Entry = { readonly en: string; readonly km?: string };
/** Values for {placeholders}. */
export type Vars = Readonly<Record<string, string | number>>;

export function isLang(v: unknown): v is Lang {
  return v === "en" || v === "km";
}

/**
 * The language for a request: a valid cookie value wins; otherwise Accept-Language whose first
 * language is Khmer ("km", "km-KH") gives "km"; anything else "en".
 */
export function pickLang(cookieValue: string | null | undefined, acceptLanguage: string | null | undefined): Lang {
  if (isLang(cookieValue)) return cookieValue;
  const first = (acceptLanguage ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  return first.startsWith("km") ? "km" : DEFAULT_LANG;
}

/** Translate: the text for `lang` (falls back to English), with {placeholders} filled from `vars`. */
export function tr(lang: Lang, entry: Entry, vars?: Vars): string {
  const text = (lang === "km" ? entry.km : undefined) || entry.en;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** The locale for Intl: "km-KH" in Khmer, else the English locale the caller used (undefined = browser default). */
export function localeOf(lang: Lang, enLocale?: string): string | undefined {
  return lang === "km" ? KM_LOCALE : enLocale;
}

/**
 * A date, time or both, in the current language. `options` are Intl.DateTimeFormat options (pass only
 * hour/minute for a time). Always Western digits.
 */
export function formatDate(lang: Lang, date: Date | number | string, options?: Intl.DateTimeFormatOptions, enLocale?: string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  // Khmer is written here, not by Intl: many browsers (and some Android WebViews) have no Khmer date data and
  // would fall back to English, and server and browser would then render different text.
  if (lang === "km" && !options?.timeZone) return formatKhmerDate(d, options);
  return new Intl.DateTimeFormat(localeOf(lang, enLocale), { ...options, numberingSystem: "latn" }).format(d);
}

const KM_MONTHS = ["មករា", "កុម្ភៈ", "មីនា", "មេសា", "ឧសភា", "មិថុនា", "កក្កដា", "សីហា", "កញ្ញា", "តុលា", "វិច្ឆិកា", "ធ្នូ"];
const KM_DAYS = ["អាទិត្យ", "ច័ន្ទ", "អង្គារ", "ពុធ", "ព្រហស្បតិ៍", "សុក្រ", "សៅរ៍"];

/** Day-month-year, Khmer month and weekday names, Western digits, 24-hour time: "ថ្ងៃពុធ 7 ធ្នូ 2026 14:05". */
function formatKhmerDate(d: Date, o: Intl.DateTimeFormatOptions = {}): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  // Like Intl: no date or time fields asked for means the date.
  const none = !o.weekday && !o.day && !o.month && !o.year && !o.hour && !o.minute && !o.second && !o.dateStyle && !o.timeStyle;
  const opt: Intl.DateTimeFormatOptions = none ? { day: "numeric", month: "numeric", year: "numeric" } : o;
  const parts: string[] = [];
  if (opt.weekday) parts.push(opt.weekday === "long" ? `ថ្ងៃ${KM_DAYS[d.getDay()]}` : KM_DAYS[d.getDay()]);
  const day = opt.day ?? (opt.dateStyle ? "numeric" : undefined);
  const month = opt.month ?? (opt.dateStyle ? (opt.dateStyle === "short" ? "numeric" : "long") : undefined);
  const year = opt.year ?? (opt.dateStyle ? "numeric" : undefined);
  const y = year === "2-digit" ? pad(d.getFullYear() % 100) : String(d.getFullYear());
  if (month === "numeric" || month === "2-digit") {
    // Numbers only: 7/12/2026 (day first, as in Cambodia).
    const m = month === "2-digit" ? pad(d.getMonth() + 1) : String(d.getMonth() + 1);
    const dd = day === "2-digit" ? pad(d.getDate()) : String(d.getDate());
    parts.push([day ? dd : null, m, year ? y : null].filter(Boolean).join("/"));
  } else {
    if (day) parts.push(day === "2-digit" ? pad(d.getDate()) : String(d.getDate()));
    if (month) parts.push(KM_MONTHS[d.getMonth()]);
    if (year) parts.push(y);
  }
  const hour = opt.hour ?? (opt.timeStyle ? "2-digit" : undefined);
  if (hour || opt.minute) {
    let time = `${hour === "2-digit" ? pad(d.getHours()) : d.getHours()}:${pad(d.getMinutes())}`;
    if (opt.second || opt.timeStyle === "medium" || opt.timeStyle === "long") time += `:${pad(d.getSeconds())}`;
    parts.push(time);
  }
  return parts.join(" ");
}

/** A number in the current language (grouping etc.). Always Western digits. */
export function formatNumber(lang: Lang, n: number, options?: Intl.NumberFormatOptions, enLocale?: string): string {
  return new Intl.NumberFormat(localeOf(lang, enLocale), { ...options, numberingSystem: "latn" } as Intl.NumberFormatOptions).format(n);
}
