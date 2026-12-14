import { privateCacheHeaders } from "../../response-headers.ts";
import { colorModeScript, colorModeVersion } from "../color-mode-script.ts";

export function GET(request: Request) {
  const current = new URL(request.url).searchParams.get("v") === colorModeVersion;
  return new Response(colorModeScript, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": current ? "public, max-age=31536000, immutable" : privateCacheHeaders["Cache-Control"],
    },
  });
}
