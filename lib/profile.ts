import type { User } from "./types";
import { tr, type Lang } from "./i18n";
import { settings } from "./i18n/settings";

/*
 * Checks for the "edit my profile" form. The browser resizes photos to 256×256 JPEG before
 * sending them, so the size limit is generous; the type is decided from the bytes, never
 * from what the client claims.
 */

export const NAME_MAX = 100;
export const BIO_MAX = 300;
export const AVATAR_MAX_BYTES = 512 * 1024;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type AvatarType = NonNullable<User["avatar"]>["type"];

function sniff(b: Buffer): AvatarType | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Turns a `data:image/...;base64,...` URL into a stored avatar, or returns an error message (in `lang`). */
export function parseAvatar(value: unknown, now: number, lang: Lang = "en"): NonNullable<User["avatar"]> | string {
  if (typeof value !== "string") return tr(lang, settings.srv_photoNotSent);
  const m = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return tr(lang, settings.srv_photoNotSent);
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length === 0) return tr(lang, settings.srv_photoEmpty);
  if (bytes.length > AVATAR_MAX_BYTES) return tr(lang, settings.srv_photoTooLarge);
  const type = sniff(bytes);
  if (!type) return tr(lang, settings.srv_photoType);
  return { type, data: bytes.toString("base64"), at: now };
}

/** Trims and limits a text field. Returns null when it isn't a string. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // Strip control characters except ordinary line breaks (bio can be multi-line).
  return value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim().slice(0, max);
}
