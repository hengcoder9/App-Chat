import { settings } from "@/lib/i18n/settings";

/**
 * The Khmer fonts the app offers (loaded in app/layout.tsx, switched by data-khmer-font in app/globals.css).
 * `note` is a translation entry: show it with t(f.note). Font names are not translated.
 */
export const KHMER_FONTS = [
  { id: "kantumruy", name: "Kantumruy Pro", note: settings.fontNoteKantumruy },
  { id: "noto", name: "Noto Sans Khmer", note: settings.fontNoteNoto },
  { id: "hanuman", name: "Hanuman", note: settings.fontNoteHanuman },
  { id: "koh", name: "Koh Santepheap", note: settings.fontNoteKoh },
] as const;

export type KhmerFontId = (typeof KHMER_FONTS)[number]["id"];

/** Where the choice is kept in the browser (per device). */
export const KHMER_FONT_KEY = "chating.khmerFont";

export function setKhmerFont(id: KhmerFontId) {
  document.documentElement.dataset.khmerFont = id;
  try {
    localStorage.setItem(KHMER_FONT_KEY, id);
  } catch {
    /* private mode: applies until the page is reloaded */
  }
}

export function currentKhmerFont(): KhmerFontId {
  const v = document.documentElement.dataset.khmerFont;
  return KHMER_FONTS.some((f) => f.id === v) ? (v as KhmerFontId) : "kantumruy";
}
