import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { NoZoom } from "@/components/NoZoom";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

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
    <html lang="en" className={inter.variable}>
      <body className="font-sans antialiased">
        <NoZoom />
        {children}
      </body>
    </html>
  );
}
