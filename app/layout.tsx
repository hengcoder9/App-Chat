import type { Metadata, Viewport } from "next";
import { Hanuman, Inter, Kantumruy_Pro, Koh_Santepheap, Noto_Sans_Khmer } from "next/font/google";
import { NoZoom } from "@/components/NoZoom";
import { KHMER_FONT_KEY } from "@/components/khmer-fonts";
import { THEME_SCRIPT } from "@/components/theme";
import { ThemeSync } from "@/components/ThemeSync";
import { LanguageProvider } from "@/components/LanguageProvider";
import { getLang } from "@/lib/i18n/server-lang";
import { tr } from "@/lib/i18n";
import { common } from "@/lib/i18n/common";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
// Khmer text (most chats). Only the Khmer letters come from these fonts; Latin text stays Inter.
// The default is preloaded; the others are fetched only if someone picks one in Settings.
const kantumruy = Kantumruy_Pro({ subsets: ["khmer"], variable: "--font-kantumruy", display: "swap" });
const notoKhmer = Noto_Sans_Khmer({ subsets: ["khmer"], variable: "--font-noto-khmer", display: "swap", preload: false });
const hanuman = Hanuman({ subsets: ["khmer"], variable: "--font-hanuman", display: "swap", preload: false });
const kohSantepheap = Koh_Santepheap({ subsets: ["khmer"], weight: ["400", "700"], variable: "--font-koh-santepheap", display: "swap", preload: false });
const fontVars = [inter, kantumruy, notoKhmer, hanuman, kohSantepheap].map((f) => f.variable).join(" ");

// Applies the Khmer font picked in Settings before the page is drawn, so the text doesn't change font after loading.
const applySavedFont = `try{var f=localStorage.getItem(${JSON.stringify(KHMER_FONT_KEY)});if(f)document.documentElement.dataset.khmerFont=f}catch(e){}`;

export async function generateMetadata(): Promise<Metadata> {
  const lang = await getLang();
  return {
    title: tr(lang, common.metaTitle),
    description: tr(lang, common.metaDescription),
    appleWebApp: { capable: true, title: "Chating", statusBarStyle: "default" },
  };
}

/** Phone-friendly: no pinch or double-tap zoom, and the page shrinks above the on-screen keyboard. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  interactiveWidget: "resizes-content",
  // Fill the whole screen; bars keep clear of the iPhone home bar and notch with env(safe-area-inset-*).
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The language (chating_lang cookie, else Accept-Language): <html lang>, the lang-km font rules in globals.css, and every t().
  const lang = await getLang();
  return (
    <html lang={lang} className={`${fontVars}${lang === "km" ? " lang-km" : ""}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: applySavedFont }} />
        {/* Light or dark mode before the page is drawn (components/theme.ts). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <NoZoom />
        <ThemeSync />
        <LanguageProvider initialLang={lang}>{children}</LanguageProvider>
      </body>
    </html>
  );
}
