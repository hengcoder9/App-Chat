import { tr, type Lang } from "./index";

/**
 * Labels the server stores for media-only messages (lib/ingest.ts previewText, the platform parsers):
 * the chat-list preview and attachment bubbles show them. They are saved in English; the browser
 * translates them when it draws them, with mediaLabel().
 */
export const media = {
  photo: { en: "📷 Photo", km: "📷 រូបថត" },
  video: { en: "🎬 Video", km: "🎬 វីដេអូ" },
  voice: { en: "🎤 Voice message", km: "🎤 សារជាសំឡេង" },
  audio: { en: "🎵 Audio", km: "🎵 សំឡេង" },
  file: { en: "📎 File", km: "📎 ឯកសារ" },
  sticker: { en: "Sticker", km: "ស្ទីគ័រ" },
  location: { en: "📍 Location", km: "📍 ទីតាំង" },
  poll: { en: "📊 Poll", km: "📊 ការស្ទង់មតិ" },
  attachment: { en: "Attachment", km: "ឯកសារភ្ជាប់" },
} as const;

const LABELS = new Map<string, (typeof media)[keyof typeof media]>(Object.values(media).map((e) => [e.en, e]));

/**
 * A stored media label in `lang`: only the exact labels above (and "<emoji> Sticker") are translated;
 * real message text, file names, "GIF" and anything else pass through unchanged.
 */
export function mediaLabel(lang: Lang, text: string): string;
export function mediaLabel(lang: Lang, text: string | undefined): string | undefined;
export function mediaLabel(lang: Lang, text: string | undefined): string | undefined {
  if (!text || lang === "en") return text;
  const e = LABELS.get(text);
  if (e) return tr(lang, e);
  const sticker = /^(\S+) Sticker$/u.exec(text);
  if (sticker && !/[\p{L}\p{N}]/u.test(sticker[1])) return `${sticker[1]} ${tr(lang, media.sticker)}`;
  return text;
}
