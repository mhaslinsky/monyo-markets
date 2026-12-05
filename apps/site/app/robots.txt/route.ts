import { privateCacheHeaders } from "../../response-headers.ts";

export function GET() {
  return new Response("User-agent: *\nDisallow: /\n", {
    headers: { ...privateCacheHeaders, "Content-Type": "text/plain; charset=utf-8" },
  });
}
