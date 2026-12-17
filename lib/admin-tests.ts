import { Api, TelegramClient, sessions } from "telegram";
import type { LogLevel } from "telegram/extensions/Logger";
import { cfg } from "./config";
import { admin } from "./i18n/admin";
import { tr, type Lang } from "./i18n";

export type TestTarget = "telegram-account" | "telegram-bot" | "facebook";

/** Checks the saved credentials against the real service. Never returns the secret itself. Messages in `lang` (the services' own errors as they come). */
export async function testConnection(target: TestTarget, lang: Lang = "en"): Promise<{ ok: boolean; message: string }> {
  const t = (e: Parameters<typeof tr>[1], vars?: Parameters<typeof tr>[2]) => tr(lang, e, vars);
  try {
    if (target === "telegram-bot") {
      const token = cfg("TELEGRAM_BOT_TOKEN");
      if (!token) return { ok: false, message: t(admin.srv_noBotToken) };
      const r = await fetch(`https://api.telegram.org/bot${token}/getMe`);
      const j = (await r.json()) as { ok: boolean; result?: { username: string }; description?: string };
      return j.ok ? { ok: true, message: t(admin.srv_botWorks, { username: j.result!.username }) } : { ok: false, message: j.description ?? t(admin.srv_tgRejectedToken) };
    }

    if (target === "telegram-account") {
      const id = Number(cfg("TELEGRAM_API_ID"));
      const hash = cfg("TELEGRAM_API_HASH");
      if (!id || !hash) return { ok: false, message: t(admin.srv_saveApiFirst) };
      const client = new TelegramClient(new sessions.StringSession(""), id, hash, { connectionRetries: 1 });
      client.setLogLevel("none" as LogLevel);
      try {
        await client.connect();
        // Telegram checks api_id/api_hash on this call without starting a sign-in.
        await client.invoke(new Api.auth.ExportLoginToken({ apiId: id, apiHash: hash, exceptIds: [] }));
        return { ok: true, message: t(admin.srv_apiValid) };
      } finally {
        await client.destroy().catch(() => {});
      }
    }

    const appId = cfg("MESSENGER_APP_ID");
    const secret = cfg("MESSENGER_APP_SECRET");
    if (!appId || !secret) return { ok: false, message: t(admin.srv_saveAppFirst) };
    const v = cfg("MESSENGER_GRAPH_VERSION") || "v23.0";
    const r = await fetch(`https://graph.facebook.com/${v}/${appId}?fields=name&access_token=${encodeURIComponent(`${appId}|${secret}`)}`);
    const j = (await r.json()) as { name?: string; error?: { message: string } };
    return j.name ? { ok: true, message: t(admin.srv_metaFound, { name: j.name }) } : { ok: false, message: j.error?.message ?? t(admin.srv_fbRejected) };
  } catch (e) {
    const err = e as { errorMessage?: string; message?: string };
    const code = err.errorMessage ?? err.message ?? String(e);
    return { ok: false, message: code === "API_ID_INVALID" ? t(admin.srv_apiInvalid) : code };
  }
}
