import { requireUser } from "@/lib/auth";
import { demoEnabled } from "@/lib/demo";
import { canWaitForUpdates } from "@/lib/events";
import { deployEnvMessage, missingDeployEnv } from "@/lib/deploy-env";
import { usingBlob } from "@/lib/files";
import { messengerStatus } from "@/lib/platforms/messenger";
import { telegramStatus } from "@/lib/platforms/telegram";
import { telegramUserStatus } from "@/lib/platforms/telegram-user";
import type { AppStatus } from "@/lib/types";
import { cfg } from "@/lib/config";
import { ownerMaps } from "@/lib/ownership";
import { listUsers } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const admin = auth.role === "admin";
  // Members get only their own Telegram accounts and Pages; the bot and setup fields are the app's and stay.
  // ownerMaps first: it gives owners to accounts and Pages connected before owners were recorded.
  const maps = await ownerMaps();
  const [telegram, telegramUser, messenger, users] = await Promise.all([
    telegramStatus(),
    telegramUserStatus(auth.id, admin ? undefined : (a) => maps.tg[a.id] === auth.id),
    messengerStatus(admin, admin ? undefined : (p) => maps.pages[p.id] === auth.id),
    listUsers(),
  ]);
  // Who connected each Telegram account and Facebook Page, by name (Settings shows it next to them).
  const nameOf = (id?: string) => (id ? users.find((u) => u.id === id)?.name : undefined);
  telegramUser.accounts = telegramUser.accounts.map((a) => ({ ...a, ownerName: nameOf(a.ownerId) }));
  messenger.pages = messenger.pages.map((p) => ({ ...p, connectedByName: nameOf(p.connectedBy) }));
  const missing = missingDeployEnv();
  const status: AppStatus & { uploads: "blob" | "form"; setupError?: string } = {
    telegram,
    telegramUser,
    messenger,
    demo: demoEnabled(),
    publicUrl: cfg("PUBLIC_URL") || undefined,
    // "blob": the browser uploads files to Blob storage first (Vercel); "form": files go in the message form.
    uploads: usingBlob() ? "blob" : "form",
    // "wait": /api/updates?wait=1 holds its answer until something changes (one machine); "poll" on Vercel.
    updates: canWaitForUpdates() ? "wait" : "poll",
    // Vercel settings still missing (e.g. BLOB_READ_WRITE_TOKEN: sending files fails until it's set).
    setupError: missing.length ? deployEnvMessage(missing) : undefined,
  };
  return Response.json(status);
}
