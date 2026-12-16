import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // GramJS (Telegram MTProto client) runs in Node and should not be bundled.
  serverExternalPackages: ["telegram"],
  images: { remotePatterns: [{ protocol: "https", hostname: "**" }] },
};

export default nextConfig;
