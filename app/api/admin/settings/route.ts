import { requireAdmin } from "@/lib/auth";
import { SETTINGS, cfg, mask, settingSource, updateSettings, type SettingKey } from "@/lib/config";
import { seedDemo } from "@/lib/demo";
import { admin, adminSettings } from "@/lib/i18n/admin";
import { getLang } from "@/lib/i18n/server-lang";
import { tr, type Lang } from "@/lib/i18n";
import { resetMessengerStatus } from "@/lib/platforms/messenger";
import { setupTelegramBot } from "@/lib/platforms/telegram";

export const dynamic = "force-dynamic";

function list(lang: Lang) {
  return SETTINGS.map((d) => {
    const value = cfg(d.key);
    const text = adminSettings[d.key];
    return {
      key: d.key,
      group: d.group,
      label: text ? tr(lang, text.label) : d.label,
      help: text ? tr(lang, text.help) : d.help,
      secret: Boolean(d.secret),
      options: d.options,
      placeholder: d.placeholder,
      source: settingSource(d.key),
      hasValue: Boolean(value),
      // Secrets are never sent back in full.
      value: d.secret ? mask(value) : value,
    };
  });
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  return Response.json(list(await getLang()));
}

/** Body: { changes: { KEY: "new value" | null } }. null = remove the saved value (use .env.local). */
export async function PUT(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const lang = await getLang();
  const { changes } = (await req.json().catch(() => ({}))) as { changes?: Partial<Record<SettingKey, string | null>> };
  if (!changes || typeof changes !== "object") return Response.json({ error: tr(lang, admin.srv_nothingToSave) }, { status: 400 });

  const errors = await updateSettings(changes, lang);
  if (Object.keys(errors).length) return Response.json({ errors }, { status: 400 });

  const keys = Object.keys(changes);
  if (keys.some((k) => k.startsWith("TELEGRAM_BOT") || k === "TELEGRAM_MODE" || k === "TELEGRAM_WEBHOOK_SECRET" || k === "PUBLIC_URL")) {
    // The settings are saved either way; a problem here shows up in the bot's status.
    await setupTelegramBot().catch((e) => console.error("[telegram] applying bot settings failed:", (e as Error).message));
  }
  if (keys.some((k) => k.startsWith("MESSENGER_"))) resetMessengerStatus();
  if (keys.includes("DEMO_MODE")) await seedDemo();
  return Response.json(list(lang));
}
