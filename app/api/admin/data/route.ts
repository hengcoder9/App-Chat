import { after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { publish } from "@/lib/events";
import { deleteFolder, folderUsage } from "@/lib/files";
import { importConversations, listPages } from "@/lib/platforms/messenger";
import { listAccounts } from "@/lib/platforms/telegram-user";
import { STATS_SINCE_KEY } from "@/lib/stats";
import { deleteConversation, deleteMeta, getMeta, listConversations, listMessages, setMeta } from "@/lib/store";
import { tgKeys } from "@/lib/tg-accounts";

/*
 * Admin → Data: what's stored, and actions that clear it. Accounts, sign-in, connected Telegram/Facebook
 * logins and API keys are never touched here.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const FOLDERS = ["avatars/", "media/", "uploads/"] as const;

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const convs = await listConversations();
  let messages = 0;
  for (const c of convs) messages += (await listMessages(c.id, 100_000)).length;
  const files = { files: 0, bytes: 0 };
  for (const f of FOLDERS) {
    const u = await folderUsage(f).catch(() => ({ files: 0, bytes: 0 }));
    files.files += u.files;
    files.bytes += u.bytes;
  }
  const since = Number((await getMeta(STATS_SINCE_KEY)) ?? 0) || null;
  return Response.json({ chats: convs.length, messages, files, statsSince: since });
}

type Action = "chats" | "media" | "stats" | "stats-all";

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;
  const { action } = (await req.json().catch(() => ({}))) as { action?: Action };

  if (action === "chats") {
    const convs = await listConversations();
    for (const c of convs) await deleteConversation(c.id);
    // Telegram fetches each account's recent chats again from scratch: forget what it had seen
    // (not the saved chat keys, folders or logins).
    for (const acct of await listAccounts()) {
      const K = tgKeys(acct);
      for (const prefix of [K.top, K.hist, K.readPending]) await deleteMeta(prefix, true);
      await deleteMeta(K.syncLast);
    }
    // Messenger: bring back each Page's recent conversations, after the answer is sent.
    const pages = await listPages();
    after(async () => {
      for (const p of pages) await importConversations(p.id).catch((e) => console.error(`[admin] re-import ${p.name} failed:`, (e as Error).message));
    });
    await publish({ type: "reset" });
    return Response.json({ ok: true, removed: convs.length, message: `Removed ${convs.length} chats and their messages. Recent Telegram and Messenger chats come back within a minute.` });
  }

  if (action === "media") {
    let removed = 0;
    for (const f of FOLDERS) removed += await deleteFolder(f);
    // What we remembered about those files: names/types of Telegram media, sent files, Messenger photo dates.
    for (const prefix of ["tg.media.info:", "upload:", "fb.avatarAt:"]) await deleteMeta(prefix, true);
    await publish({ type: "reset" });
    return Response.json({ ok: true, removed, message: `Deleted ${removed} stored files. Chat photos and Telegram media download again when they're shown; files you sent before can't be opened any more.` });
  }

  if (action === "stats") {
    await setMeta(STATS_SINCE_KEY, Date.now());
    return Response.json({ ok: true, message: "The dashboard now counts from this moment. No chats or messages were deleted." });
  }

  if (action === "stats-all") {
    await deleteMeta(STATS_SINCE_KEY);
    return Response.json({ ok: true, message: "The dashboard counts all stored messages again." });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
