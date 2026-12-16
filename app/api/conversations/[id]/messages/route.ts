import { requireUser } from "@/lib/auth";
import { webmOpusToOgg } from "@/lib/ogg";
import { loadHistory, telegramMediaUrl } from "@/lib/platforms/telegram-user";
import { sendToConversation } from "@/lib/send";
import { getConversation, listMessages } from "@/lib/store";
import { MAX_UPLOAD_BYTES, cleanFileName, type OutgoingFile } from "@/lib/uploads";
import type { Message } from "@/lib/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bad = (error: string, status = 400) => Response.json({ error }, { status });

export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);
  const conv = getConversation(id);
  if (!conv) return Response.json({ error: "Not found" }, { status: 404 });
  if (conv.platform === "telegram" && conv.source === "user") {
    await loadHistory(conv).catch((e) => console.error("[telegram account] history:", (e as Error).message));
    return Response.json(listMessages(id).map(withMediaLinks));
  }
  return Response.json(listMessages(id));
}

/** Messages saved before media links existed: point their files at the Telegram media route. */
function withMediaLinks(m: Message): Message {
  const ref = /^(-?\d+):(\d+)$/.exec(m.externalId ?? "");
  if (!ref || !m.attachments?.some((a) => !a.url && ["image", "video", "audio", "file"].includes(a.kind))) return m;
  return {
    ...m,
    attachments: m.attachments.map((a) =>
      a.url || !["image", "video", "audio", "file"].includes(a.kind)
        ? a
        : { ...a, url: telegramMediaUrl(ref[1], ref[2]), voice: a.voice ?? (a.label?.startsWith("🎤") || undefined) },
    ),
  };
}

/**
 * Send a reply. JSON { text } for text, or multipart form data with
 * text (caption, optional), file, and for recorded voice messages voice=1 and duration (seconds).
 */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const id = decodeURIComponent((await ctx.params).id);

  let text = "";
  let file: OutgoingFile | undefined;
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return bad("Files can be up to 50 MB.", 413);
    const form = await req.formData().catch(() => null);
    if (!form) return bad("The upload didn't arrive completely. Try again.");
    text = String(form.get("text") ?? "").trim();
    const f = form.get("file");
    if (f instanceof File) {
      if (!f.size) return bad("That file is empty.");
      if (f.size > MAX_UPLOAD_BYTES) return bad("Files can be up to 50 MB.", 413);
      const prepared = await prepareFile(f, form.get("voice") === "1", Number(form.get("duration")), Number(form.get("width")), Number(form.get("height")));
      if (typeof prepared === "string") return bad(prepared);
      file = prepared;
    }
  } else {
    const b = (await req.json().catch(() => ({}))) as { text?: string };
    text = b.text?.trim() ?? "";
  }

  if (!text && !file) return bad("Message is empty");
  if (text.length > 4000) return bad("Message is too long (4000 max)");
  if (file && text.length > 1024) return bad("A caption can be up to 1024 characters.");
  try {
    return Response.json(await sendToConversation(id, text, file));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 404 });
  }
}

/** A positive number up to max, or undefined. */
const upTo = (n: number, max: number) => (Number.isFinite(n) && n > 0 && n <= max ? n : undefined);

async function prepareFile(f: File, voice: boolean, duration: number, width: number, height: number): Promise<OutgoingFile | string> {
  const data = Buffer.from(await f.arrayBuffer());
  const mime = (f.type || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const seconds = Number.isFinite(duration) && duration > 0 ? Math.min(duration, voice ? 3600 : 24 * 3600) : undefined;
  if (!voice) {
    const media = mime.startsWith("video/") || mime.startsWith("audio/");
    const w = mime.startsWith("video/") ? upTo(Math.round(width), 16384) : undefined;
    const h = mime.startsWith("video/") ? upTo(Math.round(height), 16384) : undefined;
    return { data, name: cleanFileName(f.name), mime, voice: false, duration: media ? seconds : undefined, width: w && h ? w : undefined, height: w && h ? h : undefined };
  }

  // Voice messages: Telegram wants Ogg/Opus. Chrome/Edge record WebM/Opus, which is repackaged here.
  if (mime === "audio/webm" || mime === "video/webm") {
    const ogg = webmOpusToOgg(data);
    if (!ogg) return "Couldn't read the recording. Try again.";
    return { data: ogg.ogg, name: "voice.ogg", mime: "audio/ogg", voice: true, duration: seconds ?? ogg.duration };
  }
  if (mime === "audio/ogg") return { data, name: "voice.ogg", mime, voice: true, duration: seconds };
  if (mime === "audio/mp4" || mime === "audio/x-m4a" || mime === "audio/aac") return { data, name: "voice.m4a", mime: "audio/mp4", voice: true, duration: seconds };
  return "This browser recorded audio in a format that can't be sent. Try Chrome, Edge or Firefox.";
}
