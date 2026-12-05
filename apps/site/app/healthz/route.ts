import { privateCacheHeaders } from "../../response-headers.ts";

export function GET() {
  return new Response("ok", {
    headers: { ...privateCacheHeaders, "Content-Type": "text/plain; charset=utf-8" },
  });
}
