import { SITE_SCRIPT } from "@monyo-markets/contract/site-countdown";
import { privateCacheHeaders } from "../../response-headers.ts";

export function GET() {
  return new Response(SITE_SCRIPT, {
    headers: { ...privateCacheHeaders, "Content-Type": "text/javascript; charset=utf-8" },
  });
}
