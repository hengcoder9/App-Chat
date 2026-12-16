/** The Khmer fonts the app offers (loaded in app/layout.tsx, switched by data-khmer-font in app/globals.css). */
export const KHMER_FONTS = [
  { id: "kantumruy", name: "Kantumruy Pro", note: "Modern, clean (default)" },
  { id: "noto", name: "Noto Sans Khmer", note: "Plain, very readable" },
  { id: "hanuman", name: "Hanuman", note: "Classic, with serifs" },
  { id: "koh", name: "Koh Santepheap", note: "Traditional style" },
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
