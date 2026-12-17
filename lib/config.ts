import { admin, adminSettings } from "./i18n/admin";
import { tr, type Lang } from "./i18n";
import { seal, unseal } from "./secure";
import { deleteMeta, getMeta, metaWithPrefix, setMeta } from "./store";

/*
 * App settings that admins can edit on /admin. A value saved there wins over .env.local;
 * clearing it falls back to .env.local again. Saved values are stored encrypted.
 * AUTH_SECRET and SETUP_CODE are not here on purpose: they are needed before anyone can sign in.
 */

export type SettingKey =
  | "TELEGRAM_API_ID"
  | "TELEGRAM_API_HASH"
  | "TELEGRAM_BOT_TOKEN"
  | "TELEGRAM_MODE"
  | "TELEGRAM_WEBHOOK_SECRET"
  | "MESSENGER_APP_ID"
  | "MESSENGER_APP_SECRET"
  | "MESSENGER_VERIFY_TOKEN"
  | "MESSENGER_PAGE_ACCESS_TOKEN"
  | "MESSENGER_GRAPH_VERSION"
  | "PUBLIC_URL"
  | "DEMO_MODE"
  | "ANAJAKPAY_PROFILE_ID"
  | "ANAJAKPAY_SECRET";

export interface SettingDef {
  key: SettingKey;
  group: "telegram-account" | "telegram-bot" | "facebook" | "app" | "billing";
  label: string;
  help: string;
  secret?: boolean;
  options?: string[];
  placeholder?: string;
  pattern?: RegExp;
  patternHelp?: string;
}

export const SETTINGS: SettingDef[] = [
  { key: "TELEGRAM_API_ID", group: "telegram-account", label: "API ID", help: "From my.telegram.org → API development tools.", pattern: /^\d{3,12}$/, patternHelp: "Numbers only.", placeholder: "1234567" },
  { key: "TELEGRAM_API_HASH", group: "telegram-account", label: "API hash", help: "32-character hash shown next to the API ID.", secret: true, pattern: /^[a-f0-9]{32}$/i, patternHelp: "32 hexadecimal characters." },

  { key: "TELEGRAM_BOT_TOKEN", group: "telegram-bot", label: "Bot token", help: "From @BotFather → /newbot.", secret: true, pattern: /^\d+:[\w-]{30,}$/, patternHelp: "Looks like 123456:ABC-DEF…" },
  { key: "TELEGRAM_MODE", group: "telegram-bot", label: "Receive mode", help: "polling works on localhost; webhook needs Public URL.", options: ["polling", "webhook"] },
  { key: "TELEGRAM_WEBHOOK_SECRET", group: "telegram-bot", label: "Webhook secret (optional)", help: "Random string Telegram sends back so forged webhook calls are rejected. Left empty, one is made from AUTH_SECRET.", secret: true, pattern: /^[A-Za-z0-9_-]{1,256}$/, patternHelp: "Letters, digits, _ and - only (up to 256)." },

  { key: "MESSENGER_APP_ID", group: "facebook", label: "App ID", help: "Meta app → Settings → Basic.", pattern: /^\d{5,20}$/, patternHelp: "Numbers only." },
  { key: "MESSENGER_APP_SECRET", group: "facebook", label: "App secret", help: "Meta app → Settings → Basic. Also verifies webhook signatures.", secret: true, pattern: /^[a-f0-9]{32}$/i, patternHelp: "32 hexadecimal characters." },
  { key: "MESSENGER_VERIFY_TOKEN", group: "facebook", label: "Webhook verify token", help: "Any string. Enter the same value in Meta app → Messenger → Webhooks.", secret: true },
  { key: "MESSENGER_PAGE_ACCESS_TOKEN", group: "facebook", label: "Page access token (optional)", help: "Only if you don't use “Continue with Facebook”. Receiving messages also needs the App secret.", secret: true },
  { key: "MESSENGER_GRAPH_VERSION", group: "facebook", label: "Graph API version", help: "e.g. v23.0", pattern: /^v\d+\.\d+$/, patternHelp: "Like v23.0", placeholder: "v23.0" },

  { key: "PUBLIC_URL", group: "app", label: "Public URL", help: "HTTPS address of this app (for webhooks and Facebook Login), e.g. an ngrok URL.", pattern: /^https?:\/\/[^\s/]+(\/[^\s]*)?$/, patternHelp: "A full URL like https://inbox.example.com", placeholder: "https://…" },
  { key: "DEMO_MODE", group: "app", label: "Sample chats", help: "Show sample conversations that reply by themselves.", options: ["true", "false"] },

  { key: "ANAJAKPAY_PROFILE_ID", group: "billing", label: "Merchant profile ID", help: "The long code in your AnajakPay docs and checkout links, right after anajakpay.com/api/.", secret: true, pattern: /^[A-Za-z0-9]{16,64}$/, patternHelp: "Letters and digits only (usually 32)." },
  { key: "ANAJAKPAY_SECRET", group: "billing", label: "Secret key", help: "AnajakPay dashboard → Settings. Signs the payment QR codes and checks payment callbacks.", secret: true, pattern: /^\S{8,200}$/, patternHelp: "At least 8 characters, no spaces." },
];

/**
 * Each setting is stored on its own (settings:<KEY>, sealed), so two admins saving different
 * settings at the same time don't overwrite each other. Older versions kept one sealed blob
 * under "settings": it is still read, and moved to the new keys on the next save.
 */
const LEGACY_KEY = "settings";
const PREFIX = "settings:";

type Saved = Partial<Record<SettingKey, string>>;

const g = globalThis as unknown as { __settings?: Saved; __settingsAt?: number; __settingsLoading?: Promise<void>; __settingsWarned?: Set<string> };

/** Logs a problem once per instance (settings are read every few seconds). */
function warnOnce(msg: string) {
  const seen = (g.__settingsWarned ??= new Set());
  if (seen.has(msg)) return;
  seen.add(msg);
  console.error(msg);
}

/** How long an instance trusts its copy of the settings before reading them again. */
const SETTINGS_TTL_MS = 5_000;

const isKey = (k: string): k is SettingKey => SETTINGS.some((d) => d.key === k);

/** The legacy blob's values; null when there's one but it can't be read (AUTH_SECRET changed). */
function parseLegacy(raw: string | number | undefined): Saved | null {
  if (raw === undefined) return {};
  const plain = unseal(String(raw));
  if (plain === null) return null;
  try {
    return JSON.parse(plain) as Saved;
  } catch {
    return null;
  }
}

/** Reads every saved setting. Store errors are thrown, never turned into "nothing saved". */
async function readSaved(): Promise<{ values: Saved; legacy: Saved | null; hasLegacy: boolean }> {
  const [legacyRaw, perKey] = await Promise.all([getMeta(LEGACY_KEY), metaWithPrefix(PREFIX)]);
  const legacy = parseLegacy(legacyRaw);
  if (legacy === null) warnOnce("[settings] the old saved settings can't be read with this AUTH_SECRET; they are ignored.");
  const values: Saved = { ...(legacy ?? {}) };
  for (const [k, box] of Object.entries(perKey)) {
    const key = k.slice(PREFIX.length);
    if (!isKey(key)) continue;
    const v = unseal(String(box));
    // Unreadable (AUTH_SECRET changed): treat as not saved; saving it again replaces it.
    if (v === null) warnOnce(`[settings] ${key} can't be read with this AUTH_SECRET; save it again on /admin.`);
    else values[key] = v;
  }
  return { values, legacy, hasLegacy: legacyRaw !== undefined };
}

/**
 * Reads the saved settings into this instance's cache (at most every few seconds).
 * Await it once per request before cfg() is used: getCurrentUser/requireUser do, and so do the webhook routes.
 * If the store can't be read and there's no earlier copy, it throws: running on the environment alone
 * would skip secrets saved on /admin (e.g. webhook checks would let forged calls in).
 */
export async function loadSettings(force = false): Promise<void> {
  if (!force && g.__settings && Date.now() - (g.__settingsAt ?? 0) < SETTINGS_TTL_MS) return;
  g.__settingsLoading ??= (async () => {
    try {
      g.__settings = (await readSaved()).values;
      g.__settingsAt = Date.now();
    } catch (e) {
      if (!g.__settings) throw e;
      // Keep the copy we have (not re-stamped, so the next request tries again).
      console.error("[settings] couldn't read the saved settings, using the last copy:", (e as Error).message);
    }
  })().finally(() => {
    g.__settingsLoading = undefined;
  });
  return g.__settingsLoading;
}

function saved(): Saved {
  return g.__settings ?? {};
}

/** Current value: saved on /admin, else the environment (.env.local or Vercel), else "". Call loadSettings() first. */
export function cfg(key: SettingKey): string {
  const v = saved()[key];
  return (v ?? process.env[key] ?? "").trim();
}

export function settingSource(key: SettingKey): "admin" | "env" | "unset" {
  if (saved()[key] !== undefined) return "admin";
  return process.env[key]?.trim() ? "env" : "unset";
}

/**
 * Saves values; `null` removes the saved value (falls back to the environment). Returns errors by key, in `lang`.
 * (Labels, help lines and format errors in other languages: adminSettings in lib/i18n/admin.ts, by key.)
 */
export async function updateSettings(changes: Partial<Record<SettingKey, string | null>>, lang: Lang = "en"): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  const writes: [SettingKey, string | null][] = [];
  for (const [k, raw] of Object.entries(changes)) {
    const def = SETTINGS.find((d) => d.key === k);
    if (!def) {
      errors[k] = tr(lang, admin.srv_unknownSetting);
      continue;
    }
    if (raw === null) {
      writes.push([def.key, null]);
      continue;
    }
    const v = String(raw).trim();
    const patternHelp = adminSettings[def.key]?.patternHelp;
    if (v && def.options && !def.options.includes(v)) errors[k] = tr(lang, admin.srv_mustBeOneOf, { list: def.options.join(", ") });
    else if (v && def.pattern && !def.pattern.test(v)) errors[k] = patternHelp ? tr(lang, patternHelp) : (def.patternHelp ?? tr(lang, admin.srv_invalidValue));
    else if (v.length > 1000) errors[k] = tr(lang, admin.srv_tooLong);
    else writes.push([def.key, v]);
  }
  if (Object.keys(errors).length) return errors;

  // Read straight from the store (errors propagate): never decide what to write from a stale or empty copy.
  const { values, legacy, hasLegacy } = await readSaved();
  if (hasLegacy && legacy) {
    // Move the old blob to per-key entries first, so removing a key below really removes it.
    const perKey = await metaWithPrefix(PREFIX);
    for (const [k, v] of Object.entries(legacy)) if (isKey(k) && v !== undefined && perKey[PREFIX + k] === undefined) await setMeta(PREFIX + k, seal(v));
    await deleteMeta(LEGACY_KEY);
  }
  // Only the changed keys are written.
  for (const [key, v] of writes) {
    if (v === null) {
      await deleteMeta(PREFIX + key);
      delete values[key];
    } else {
      await setMeta(PREFIX + key, seal(v));
      values[key] = v;
    }
  }
  g.__settings = values;
  g.__settingsAt = Date.now();
  return {};
}

/** Shows enough of a secret to recognise it, never the whole value. */
export function mask(v: string) {
  if (!v) return "";
  return v.length <= 8 ? "••••" : `••••${v.slice(-4)}`;
}
