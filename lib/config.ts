import { seal, unseal } from "./secure";
import { getMeta, setMeta } from "./store";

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
  | "DEMO_MODE";

export interface SettingDef {
  key: SettingKey;
  group: "telegram-account" | "telegram-bot" | "facebook" | "app";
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
  { key: "TELEGRAM_WEBHOOK_SECRET", group: "telegram-bot", label: "Webhook secret", help: "Random string Telegram sends back so forged webhook calls are rejected.", secret: true },

  { key: "MESSENGER_APP_ID", group: "facebook", label: "App ID", help: "Meta app → Settings → Basic.", pattern: /^\d{5,20}$/, patternHelp: "Numbers only." },
  { key: "MESSENGER_APP_SECRET", group: "facebook", label: "App secret", help: "Meta app → Settings → Basic. Also verifies webhook signatures.", secret: true, pattern: /^[a-f0-9]{32}$/i, patternHelp: "32 hexadecimal characters." },
  { key: "MESSENGER_VERIFY_TOKEN", group: "facebook", label: "Webhook verify token", help: "Any string. Enter the same value in Meta app → Messenger → Webhooks.", secret: true },
  { key: "MESSENGER_PAGE_ACCESS_TOKEN", group: "facebook", label: "Page access token (optional)", help: "Only if you don't use “Continue with Facebook”.", secret: true },
  { key: "MESSENGER_GRAPH_VERSION", group: "facebook", label: "Graph API version", help: "e.g. v23.0", pattern: /^v\d+\.\d+$/, patternHelp: "Like v23.0", placeholder: "v23.0" },

  { key: "PUBLIC_URL", group: "app", label: "Public URL", help: "HTTPS address of this app (for webhooks and Facebook Login), e.g. an ngrok URL.", pattern: /^https?:\/\/[^\s/]+(\/[^\s]*)?$/, patternHelp: "A full URL like https://inbox.example.com", placeholder: "https://…" },
  { key: "DEMO_MODE", group: "app", label: "Sample chats", help: "Show sample conversations that reply by themselves.", options: ["true", "false"] },
];

const META_KEY = "settings";

type Saved = Partial<Record<SettingKey, string>>;

const g = globalThis as unknown as { __settings?: Saved };

function saved(): Saved {
  if (!g.__settings) {
    try {
      g.__settings = JSON.parse(unseal(getMeta(META_KEY) as string | undefined) ?? "{}") as Saved;
    } catch {
      g.__settings = {};
    }
  }
  return g.__settings;
}

/** Current value: saved on /admin, else .env.local, else "". */
export function cfg(key: SettingKey): string {
  const v = saved()[key];
  return (v ?? process.env[key] ?? "").trim();
}

export function settingSource(key: SettingKey): "admin" | "env" | "unset" {
  if (saved()[key] !== undefined) return "admin";
  return process.env[key]?.trim() ? "env" : "unset";
}

/** Saves values; `null` removes the saved value (falls back to .env.local). Returns errors by key. */
export function updateSettings(changes: Partial<Record<SettingKey, string | null>>): Record<string, string> {
  const errors: Record<string, string> = {};
  const next = { ...saved() };
  for (const [k, raw] of Object.entries(changes)) {
    const def = SETTINGS.find((d) => d.key === k);
    if (!def) {
      errors[k] = "Unknown setting";
      continue;
    }
    if (raw === null) {
      delete next[def.key];
      continue;
    }
    const v = String(raw).trim();
    if (v && def.options && !def.options.includes(v)) errors[k] = `Must be one of: ${def.options.join(", ")}`;
    else if (v && def.pattern && !def.pattern.test(v)) errors[k] = def.patternHelp ?? "Invalid value";
    else if (v.length > 1000) errors[k] = "Too long";
    else next[def.key] = v;
  }
  if (Object.keys(errors).length) return errors;
  g.__settings = next;
  setMeta(META_KEY, seal(JSON.stringify(next)));
  return {};
}

/** Shows enough of a secret to recognise it, never the whole value. */
export function mask(v: string) {
  if (!v) return "";
  return v.length <= 8 ? "••••" : `••••${v.slice(-4)}`;
}
