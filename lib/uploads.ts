import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Attachment } from "./types";

/*
 * Files you send from the inbox are kept in data/uploads/, so the chat can show them
 * (they're also sent to the platform). Served by /api/files/<id> to signed-in users only.
 */

const DIR = path.join(process.cwd(), "data", "uploads");
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export interface OutgoingFile {
  data: Buffer;
  name: string;
  mime: string;
  /** Recorded voice message (sent as a voice note where the platform has them). */
  voice: boolean;
  /** Seconds, for voice, audio and video (as the sender's browser read it). */
  duration?: number;
  /** Video size in pixels. */
  width?: number;
  height?: number;
}

const ID_RE = /^[0-9a-f-]{36}$/;

/** A safe file name: no paths, no control characters, at most 120 characters. */
export function cleanFileName(name: string, fallback = "file") {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f"<>:|?*]/g, "").trim().slice(-120);
  return clean || fallback;
}

const IMAGE = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export function attachmentKind(f: { mime: string; voice?: boolean }): Attachment["kind"] {
  if (f.voice || f.mime.startsWith("audio/")) return "audio";
  if (IMAGE.has(f.mime)) return "image";
  if (f.mime.startsWith("video/")) return "video";
  return "file";
}

export function attachmentLabel(f: { name: string; mime: string; voice?: boolean }) {
  const kind = attachmentKind(f);
  if (f.voice) return "🎤 Voice message";
  return kind === "image" ? "📷 Photo" : kind === "video" ? `🎬 ${f.name}` : kind === "audio" ? `🎵 ${f.name}` : `📎 ${f.name}`;
}

export async function saveUpload(f: OutgoingFile): Promise<Attachment> {
  const id = randomUUID();
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(path.join(DIR, id), f.data);
  await fs.writeFile(path.join(DIR, `${id}.json`), JSON.stringify({ name: f.name, mime: f.mime, size: f.data.length }));
  return {
    kind: attachmentKind(f),
    url: `/api/files/${id}`,
    label: attachmentLabel(f),
    name: f.name,
    mime: f.mime,
    size: f.data.length,
    duration: f.duration,
    voice: f.voice || undefined,
  };
}

/** Where an upload is on disk, with its name and type; null if there's no such upload. */
export async function findUpload(id: string): Promise<{ file: string; name: string; mime: string } | null> {
  if (!ID_RE.test(id)) return null;
  try {
    const meta = JSON.parse(await fs.readFile(path.join(DIR, `${id}.json`), "utf8")) as { name: string; mime: string };
    return { file: path.join(DIR, id), name: meta.name, mime: meta.mime };
  } catch {
    return null;
  }
}

/**
 * Serves a file from disk with fileHeaders, reading only what is asked for.
 * Supports one "Range: bytes=…" range (206), which audio and video players use to seek,
 * and which Safari needs before it will play at all.
 */
export async function serveFile(req: Request, file: string, mime: string, name: string): Promise<Response> {
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(file, "r");
  } catch {
    return new Response("Not found", { status: 404 });
  }
  try {
    const size = (await handle.stat()).size;
    const headers: Record<string, string> = { ...fileHeaders(mime, name), "accept-ranges": "bytes" };
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range")?.trim() ?? "");
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), size - 1);
      } else {
        start = Math.max(0, size - Number(range[2])); // "bytes=-500": the last 500 bytes
      }
      if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
      }
      status = 206;
      headers["content-range"] = `bytes ${start}-${end}/${size}`;
    }
    const length = Math.max(0, end - start + 1);
    const data = Buffer.alloc(length);
    if (length) await handle.read(data, 0, length, start);
    headers["content-length"] = String(length);
    return new Response(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { status, headers });
  } finally {
    await handle.close();
  }
}

// Types a browser may show inline. Anything else (HTML, SVG, scripts…) is served as a download,
// so a file someone sends you can't run in this app's pages.
const INLINE = /^(image\/(jpeg|png|gif|webp)|audio\/(ogg|mpeg|mp4|webm|wav|x-wav|aac|x-m4a)|video\/(mp4|webm|ogg|quicktime)|application\/pdf)$/;

/** Response headers for serving a user-supplied file safely. */
export function fileHeaders(mime: string, name: string): Record<string, string> {
  const inline = INLINE.test(mime);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return {
    "content-type": inline ? mime : "application/octet-stream",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    "cache-control": "private, max-age=86400",
  };
}
