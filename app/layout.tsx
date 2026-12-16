import type { Metadata, Viewport } from "next";
import { Hanuman, Inter, Kantumruy_Pro, Koh_Santepheap, Noto_Sans_Khmer } from "next/font/google";
import { NoZoom } from "@/components/NoZoom";
import { KHMER_FONT_KEY } from "@/components/khmer-fonts";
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

export const metadata: Metadata = {
  title: "Chating — one inbox for Messenger & Telegram",
  description: "Read and reply to Facebook Messenger and Telegram chats in one place.",
  appleWebApp: { capable: true, title: "Chating", statusBarStyle: "default" },
};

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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fontVars} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: applySavedFont }} />
      </head>
      <body className="font-sans antialiased">
        <NoZoom />
        {children}
      </body>
    </html>
  );
}
