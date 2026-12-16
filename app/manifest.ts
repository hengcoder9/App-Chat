import type { MetadataRoute } from "next";

/** Web app manifest: "Add to Home Screen" uses this name, colours and the logo (public/icons, made by scripts/make-icons.cjs). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Chating — one inbox for Messenger & Telegram",
    short_name: "Chating",
    description: "Read and reply to Facebook Messenger and Telegram chats in one place.",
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
