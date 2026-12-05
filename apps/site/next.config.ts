import { resolve } from "node:path";
import type { NextConfig } from "next";
import { privateCacheHeaders, securityHeaders } from "./response-headers.ts";

export default function config(): NextConfig {
  return {
    cacheComponents: true,
    // Prefetch the static shell when streamed islands can contain user data.
    partialPrefetching: true,
    experimental: {
      externalBrowserRuntime: true,
    },
    poweredByHeader: false,
    compress: false,
    // Next drops configured headers on its own trailing-slash redirects.
    skipTrailingSlashRedirect: true,
    output: "standalone",
    outputFileTracingRoot: resolve(import.meta.dirname, "../.."),
    pageExtensions: process.env.MONYO_SITE_TEST_BUILD === "1" ? ["tsx", "ts", "fixture.tsx"] : ["tsx", "ts"],
    async headers() {
      return [
        { source: "/:path*", headers: Object.entries(securityHeaders).map(([key, value]) => ({ key, value })) },
        { source: "/:path((?!_next/static/).*)", headers: Object.entries(privateCacheHeaders).map(([key, value]) => ({ key, value })) },
      ];
    },
  };
}
