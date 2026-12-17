import fs from "node:fs/promises";
import path from "node:path";
import { del, get, head, list, put } from "@vercel/blob";
import { onVercel, requireDeployEnv } from "./deploy-env";

/*
 * Stored files (sent files, Telegram chat photos and media), by key such as "uploads/<id>".
 * - Vercel (BLOB_READ_WRITE_TOKEN set): a private Vercel Blob store; only this app can read it.
 * - Otherwise: the data/ folder (one machine). Never on Vercel: there a missing token is an error.
 * Responses are streamed, so they aren't held by Vercel's 4.5 MB response limit, and support
 * one Range request (players use it to seek; Safari needs it to play at all).
 */

export const usingBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

/** Blob or disk for this call. On Vercel the disk is read-only, so a missing token is an error, never a fallback. */
function blob(): boolean {
  if (usingBlob()) return true;
  if (onVercel()) requireDeployEnv("BLOB_READ_WRITE_TOKEN");
  return false;
}

/** The HTTP status in a Blob "Failed to fetch blob: 416 …" error, if any. */
const blobStatus = (e: unknown) => Number(/: (\d{3})\b/.exec((e as Error)?.message ?? "")?.[1] ?? 0);

/**
 * Blob get() with a short retry for network failures ("fetch failed": seen when a page asks for dozens of
 * photos in the same second). Answers from the store (404, 416, …) are not retried.
 */
async function getBlob(key: string, opts: Parameters<typeof get>[1]): ReturnType<typeof get> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await get(key, opts);
    } catch (e) {
      if (blobStatus(e) || attempt >= 2) throw e;
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1) + Math.random() * 100));
    }
  }
}
const DIR = path.join(process.cwd(), "data");

/** Keys are made by this app from validated parts; this keeps them from leaving data/ anyway. */
function diskPath(key: string) {
  const p = path.resolve(DIR, key);
  if (!p.startsWith(DIR + path.sep)) throw new Error("Bad file key");
  return p;
}

export async function putFile(key: string, data: Buffer | Uint8Array, mime: string): Promise<void> {
  if (blob()) {
    // No copy when it already is a Buffer (a fresh download can be 50 MB, and it's still being served from memory).
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    await put(key, body, { access: "private", contentType: mime, addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  const p = diskPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, data);
}

/**
 * The whole file, or null if there's none. For small files (sidecars, photos) and files being forwarded.
 * Store trouble is thrown, not reported as "no file" (callers would otherwise redo work or say "not found").
 */
export async function readFile(key: string): Promise<Buffer | null> {
  if (blob()) {
    const r = await getBlob(key, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return Buffer.from(await new Response(r.stream).arrayBuffer());
  }
  return fs.readFile(diskPath(key)).catch(() => null);
}

export async function deleteFile(key: string): Promise<void> {
  if (blob()) {
    await del(key).catch(() => {});
    return;
  }
  await fs.unlink(diskPath(key)).catch(() => {});
}

/** Stored files under a folder ("avatars/", "media/", "uploads/"): how many, and their total size in bytes. */
export async function folderUsage(prefix: string): Promise<{ files: number; bytes: number }> {
  if (blob()) {
    let files = 0;
    let bytes = 0;
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      for (const b of page.blobs) {
        files++;
        bytes += b.size;
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return { files, bytes };
  }
  const walk = async (dir: string): Promise<{ files: number; bytes: number }> => {
    const out = { files: 0, bytes: 0 };
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        const sub = await walk(p);
        out.files += sub.files;
        out.bytes += sub.bytes;
      } else if (e.isFile()) {
        out.files++;
        out.bytes += (await fs.stat(p).catch(() => ({ size: 0 }))).size;
      }
    }
    return out;
  };
  return walk(diskPath(prefix));
}

/** Deletes every stored file under a folder ("avatars/", "media/", "uploads/"). Returns how many were removed. */
export async function deleteFolder(prefix: string): Promise<number> {
  if (!/^[a-z]+\/$/.test(prefix)) throw new Error("Bad folder");
  if (blob()) {
    let removed = 0;
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      if (page.blobs.length) await del(page.blobs.map((b) => b.url));
      removed += page.blobs.length;
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return removed;
  }
  const { files } = await folderUsage(prefix);
  await fs.rm(diskPath(prefix), { recursive: true, force: true });
  return files;
}

export async function putJson(key: string, value: unknown) {
  await putFile(key, Buffer.from(JSON.stringify(value)), "application/json");
}

export async function getJson<T>(key: string): Promise<T | null> {
  const b = await readFile(key);
  if (!b) return null;
  try {
    return JSON.parse(b.toString("utf8")) as T;
  } catch {
    return null;
  }
}

/** Parses a single "bytes=a-b" range against a file of `size` bytes: null = whole file, "bad" = 416. */
function parseRange(header: string | null, size: number): { start: number; end: number } | null | "bad" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  let start: number;
  let end = size - 1;
  if (m[1]) {
    start = Number(m[1]);
    if (m[2]) end = Math.min(Number(m[2]), size - 1);
  } else {
    start = Math.max(0, size - Number(m[2])); // "bytes=-500": the last 500 bytes
  }
  if (start >= size || start > end) return "bad";
  return { start, end };
}

/** Serves a stored file with safe headers (see fileHeaders); 404 if it doesn't exist. */
export async function serveStored(req: Request, key: string, mime: string, name: string, extra: Record<string, string> = {}): Promise<Response> {
  const headers: Record<string, string> = { ...fileHeaders(mime, name), "accept-ranges": "bytes", ...extra };
  const range = req.headers.get("range");

  if (blob()) {
    let r: Awaited<ReturnType<typeof get>>;
    try {
      r = await getBlob(key, { access: "private", headers: range ? { range } : undefined });
    } catch (e) {
      if (blobStatus(e) === 416) {
        // A range past the end: say how big the file is, as a 416 should (players then ask again).
        const size = await head(key).then((h) => h.size).catch(() => null);
        if (size === null) return new Response("Not found", { status: 404 });
        return new Response(null, { status: 416, headers: { ...headers, "cache-control": "no-store", "content-range": `bytes */${size}` } });
      }
      // Temporary store trouble is not "not found": players and browsers retry a 5xx.
      console.error("[files] couldn't read", key, (e as Error).message);
      return new Response("Couldn't load the file. Try again.", { status: 502, headers: { "cache-control": "no-store", "retry-after": "5" } });
    }
    if (!r) return new Response("Not found", { status: 404 });
    if (r.statusCode !== 200) return new Response("Couldn't load the file. Try again.", { status: 502, headers: { "cache-control": "no-store" } });
    // The store answers a Range itself (206 + Content-Range); pass that through.
    const contentRange = r.headers.get("content-range");
    if (contentRange) headers["content-range"] = contentRange;
    const length = r.headers.get("content-length");
    if (length) headers["content-length"] = length;
    return new Response(r.stream, { status: contentRange ? 206 : 200, headers });
  }

  let handle: fs.FileHandle;
  try {
    handle = await fs.open(diskPath(key), "r");
  } catch {
    return new Response("Not found", { status: 404 });
  }
  try {
    const size = (await handle.stat()).size;
    const r = parseRange(range, size);
    if (r === "bad") return new Response(null, { status: 416, headers: { ...headers, "cache-control": "no-store", "content-range": `bytes */${size}` } });
    const start = r?.start ?? 0;
    const end = r?.end ?? size - 1;
    const length = Math.max(0, end - start + 1);
    const data = Buffer.alloc(length);
    if (length) await handle.read(data, 0, length, start);
    headers["content-length"] = String(length);
    if (r) headers["content-range"] = `bytes ${start}-${end}/${size}`;
    return new Response(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { status: r ? 206 : 200, headers });
  } finally {
    await handle.close();
  }
}

/**
 * Serves a file that is already in memory (a fresh Telegram download) exactly as serveStored would serve it
 * once stored, Range included, so the first viewer needn't wait for the upload to storage.
 */
export function serveBuffer(req: Request, data: Buffer, mime: string, name: string, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { ...fileHeaders(mime, name), "accept-ranges": "bytes", ...extra };
  const size = data.length;
  const r = parseRange(req.headers.get("range"), size);
  if (r === "bad") return new Response(null, { status: 416, headers: { ...headers, "cache-control": "no-store", "content-range": `bytes */${size}` } });
  const start = r?.start ?? 0;
  const end = r?.end ?? size - 1;
  headers["content-length"] = String(end - start + 1);
  if (r) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  return new Response(streamOf(data, start, end + 1), { status: r ? 206 : 200, headers });
}

/**
 * Bytes start..end of a buffer as a stream of views, not copies: a Uint8Array body would be copied whole by
 * Response, and the same 50 MB buffer may be serving several requests at once (and being uploaded).
 */
function streamOf(data: Buffer, start: number, end: number): ReadableStream<Uint8Array> {
  const CHUNK = 256 * 1024;
  let at = start;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= end) return c.close();
      const next = Math.min(end, at + CHUNK);
      c.enqueue(data.subarray(at, next));
      at = next;
    },
  });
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
