import { privateCacheHeaders } from "../../response-headers.ts";
import { decodeLocalPath, trailingSlashLocationHeader } from "../../trailing-slash.ts";

function redirect(request: Request) {
  const location = request.headers.get(trailingSlashLocationHeader);
  if (!location || decodeLocalPath(location.split("?", 1)[0]) === null) {
    return new Response(null, { status: 404, headers: privateCacheHeaders });
  }
  return new Response(null, {
    status: 308,
    headers: { ...privateCacheHeaders, Location: location },
  });
}

export {
  redirect as GET,
  redirect as HEAD,
  redirect as POST,
  redirect as PUT,
  redirect as PATCH,
  redirect as DELETE,
  redirect as OPTIONS,
};
