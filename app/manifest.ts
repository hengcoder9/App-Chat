import type { MetadataRoute } from "next";
import { tr } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import { getLang } from "@/lib/i18n/server-lang";

/**
 * Web app manifest: "Add to Home Screen" uses this name, colours and the logo (public/icons, made by scripts/make-icons.cjs).
 * Name and description follow the chating_lang cookie (the browser sends it with the manifest request).
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const lang = await getLang();
  return {
    name: tr(lang, common.metaTitle),
    short_name: "Chating",
    description: tr(lang, common.metaDescription),
    lang,
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f6f7f9",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
