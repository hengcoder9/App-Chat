import { Api, TelegramClient, sessions } from "telegram";
import type { LogLevel } from "telegram/extensions/Logger";
import { cfg } from "./config";

export type TestTarget = "telegram-account" | "telegram-bot" | "facebook";

/** Checks the saved credentials against the real service. Never returns the secret itself. */
export async function testConnection(target: TestTarget): Promise<{ ok: boolean; message: string }> {
  try {
    if (target === "telegram-bot") {
      const token = cfg("TELEGRAM_BOT_TOKEN");
      if (!token) return { ok: false, message: "No bot token saved." };
      const r = await fetch(`https://api.telegram.org/bot${token}/getMe`);
      const j = (await r.json()) as { ok: boolean; result?: { username: string }; description?: string };
      return j.ok ? { ok: true, message: `Bot token works: @${j.result!.username}` } : { ok: false, message: j.description ?? "Telegram rejected the token." };
    }

    if (target === "telegram-account") {
      const id = Number(cfg("TELEGRAM_API_ID"));
      const hash = cfg("TELEGRAM_API_HASH");
      if (!id || !hash) return { ok: false, message: "Save API ID and API hash first." };
      const client = new TelegramClient(new sessions.StringSession(""), id, hash, { connectionRetries: 1 });
      client.setLogLevel("none" as LogLevel);
      try {
        await client.connect();
        // Telegram checks api_id/api_hash on this call without starting a sign-in.
        await client.invoke(new Api.auth.ExportLoginToken({ apiId: id, apiHash: hash, exceptIds: [] }));
        return { ok: true, message: "API ID and hash are valid." };
      } finally {
        await client.destroy().catch(() => {});
      }
    }

    const appId = cfg("MESSENGER_APP_ID");
    const secret = cfg("MESSENGER_APP_SECRET");
    if (!appId || !secret) return { ok: false, message: "Save App ID and App secret first." };
    const v = cfg("MESSENGER_GRAPH_VERSION") || "v23.0";
    const r = await fetch(`https://graph.facebook.com/${v}/${appId}?fields=name&access_token=${encodeURIComponent(`${appId}|${secret}`)}`);
    const j = (await r.json()) as { name?: string; error?: { message: string } };
    return j.name ? { ok: true, message: `Meta app found: ${j.name}` } : { ok: false, message: j.error?.message ?? "Facebook rejected the App ID / secret." };
  } catch (e) {
    const err = e as { errorMessage?: string; message?: string };
    const code = err.errorMessage ?? err.message ?? String(e);
    return { ok: false, message: code === "API_ID_INVALID" ? "Telegram says the API ID / hash are not valid." : code };
  }
}
