import { resolve } from "node:path";
import { CALLBACK_PATH, DISMISS_ANNOUNCEMENT_PATH, PROBE_PATH } from "@monyo-markets/site-server";
import type { NextConfig } from "next";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";
import { trailingSlashRoute } from "./trailing-slash.ts";
import { colorModePath } from "./app/color-mode.ts";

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
    // Preserve the incoming query's encoding in the relative Location.
    skipProxyUrlNormalize: true,
    output: "standalone",
    outputFileTracingRoot: resolve(import.meta.dirname, "../.."),
    outputFileTracingIncludes: {
      "/": [
        "./validate-startup.ts", "./config.ts", "./instrumentation-node.ts",
        "../../packages/site-server/package.json", "../../packages/site-server/src/{actions,config,request-body}.ts",
      ],
    },
    pageExtensions: process.env.MONYO_SITE_TEST_BUILD === "1" ? ["tsx", "ts", "fixture.tsx"] : ["tsx", "ts"],
    async rewrites() {
      // The proxy adapter requires absolute redirect URLs. Route handlers can send relative ones.
      return {
        beforeFiles: [
          { source: "/:path+/", destination: trailingSlashRoute },
          { source: PROBE_PATH, destination: "/api" + PROBE_PATH },
          { source: DISMISS_ANNOUNCEMENT_PATH, destination: "/api" + DISMISS_ANNOUNCEMENT_PATH },
        ],
        afterFiles: [],
        fallback: [],
      };
    },
    async headers() {
      return [
        { source: "/:path*", headers: Object.entries(securityHeaders).map(([key, value]) => ({ key, value })) },
        { source: CALLBACK_PATH, headers: Object.entries(callbackSecurityHeaders).map(([key, value]) => ({ key, value })) },
        { source: `/:path((?!_next/static/|${colorModePath.slice(1).replace(".", "\\.")}$).*)`, headers: Object.entries(privateCacheHeaders).map(([key, value]) => ({ key, value })) },
      ];
    },
  };
}
