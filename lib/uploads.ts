import { randomUUID } from "node:crypto";
import { getJson, putFile } from "./files";
import { getMeta, setMeta } from "./store";
import type { Attachment } from "./types";

/*
 * Files you send from the inbox are kept (data/uploads/ or Blob storage, see lib/files.ts), so the chat
 * can show them (they're also sent to the platform). Served by /api/files/<id> to the person who sent it
 * and to whoever can see its chat (lib/ownership.ts).
 */

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * Where the browser may put a file before sending it (Blob storage): one plain name under incoming/.
 * No other characters and not just dots, so no "..", "%2e%2e" or "/" can make it point at another stored file.
 */
export const INCOMING_PATH = /^incoming\/(?!\.+$)[A-Za-z0-9._-]{1,200}$/;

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

/** `to`: the chat it is sent to and the app user sending it, who may open it later. */
export async function saveUpload(f: OutgoingFile, to: { conversationId: string; by?: string }): Promise<Attachment> {
  const id = randomUUID();
  await putFile(`uploads/${id}`, f.data, f.mime);
  // Name and type go in the database, not a .json file next to it: on Vercel each stored file
  // costs a Blob operation (the free plan has few), and reading the database is cheaper.
  await setMeta(`upload:${id}`, JSON.stringify({ name: f.name, mime: f.mime, size: f.data.length, conversationId: to.conversationId, by: to.by }));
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

type UploadInfo = { name: string; mime: string; conversationId?: string; by?: string };

/**
 * An upload's storage key, name and type, and the chat it was sent to and by whom (missing on files sent
 * before that was recorded); null if there's no such upload.
 */
export async function findUpload(id: string): Promise<({ key: string } & UploadInfo) | null> {
  if (!ID_RE.test(id)) return null;
  const saved = await getMeta(`upload:${id}`);
  let meta: UploadInfo | null = null;
  if (typeof saved === "string") {
    try {
      meta = JSON.parse(saved) as UploadInfo;
    } catch {
      meta = null;
    }
  }
  // Files sent before this change have a .json file instead.
  meta ??= await getJson<UploadInfo>(`uploads/${id}.json`);
  return meta ? { key: `uploads/${id}`, name: meta.name, mime: meta.mime, conversationId: meta.conversationId, by: meta.by } : null;
}


export { fileHeaders } from "./files";
