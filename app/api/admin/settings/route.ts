import { requireAdmin } from "@/lib/auth";
import { SETTINGS, cfg, mask, settingSource, updateSettings, type SettingKey } from "@/lib/config";
import { seedDemo } from "@/lib/demo";
import { resetMessengerStatus } from "@/lib/platforms/messenger";
import { setupTelegramBot } from "@/lib/platforms/telegram";

export const dynamic = "force-dynamic";

function list() {
  return SETTINGS.map((d) => {
    const value = cfg(d.key);
    return {
      key: d.key,
      group: d.group,
      label: d.label,
      help: d.help,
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
  return Response.json(list());
}

/** Body: { changes: { KEY: "new value" | null } }. null = remove the saved value (use .env.local). */
export async function PUT(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const { changes } = (await req.json().catch(() => ({}))) as { changes?: Partial<Record<SettingKey, string | null>> };
  if (!changes || typeof changes !== "object") return Response.json({ error: "Nothing to save" }, { status: 400 });

  const errors = await updateSettings(changes);
  if (Object.keys(errors).length) return Response.json({ errors }, { status: 400 });

  const keys = Object.keys(changes);
  if (keys.some((k) => k.startsWith("TELEGRAM_BOT") || k === "TELEGRAM_MODE" || k === "TELEGRAM_WEBHOOK_SECRET" || k === "PUBLIC_URL")) {
    // The settings are saved either way; a problem here shows up in the bot's status.
    await setupTelegramBot().catch((e) => console.error("[telegram] applying bot settings failed:", (e as Error).message));
  }
  if (keys.some((k) => k.startsWith("MESSENGER_"))) resetMessengerStatus();
  if (keys.includes("DEMO_MODE")) await seedDemo();
  return Response.json(list());
}
