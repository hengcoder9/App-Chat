import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // A self-contained server in .next/standalone, for hosting without Vercel (cPanel with Passenger: scripts/deploy-cpanel.sh).
  output: "standalone",
  // GramJS (Telegram MTProto client) runs in Node and should not be bundled.
  // Its subpaths loaded through createRequire (telegram/events, telegram/client/uploads) are
  // also required by the package's own entry with plain require() calls, so tracing includes them.
  serverExternalPackages: ["telegram"],
  experimental: {
    // On one machine, requests pass through proxy.ts, which buffers the body; allow file uploads up
    // to 50 MB (+ form overhead). On Vercel, files go straight to Blob storage instead.
    proxyClientMaxBodySize: "52mb",
  },
};

export default nextConfig;
