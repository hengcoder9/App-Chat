import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // GramJS (Telegram MTProto client) runs in Node and should not be bundled.
  serverExternalPackages: ["telegram"],
  images: { remotePatterns: [{ protocol: "https", hostname: "**" }] },
  experimental: {
    // Requests pass through proxy.ts, which buffers the body; allow file uploads up to 50 MB (+ form overhead).
    proxyClientMaxBodySize: "52mb",
  },
};

export default nextConfig;
