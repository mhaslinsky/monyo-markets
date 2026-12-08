import { authResponse, protectedSession } from "../../../../../auth.ts";
import { readSiteConfig } from "../../../../../config.ts";
import { playerAdministration } from "../../../../../player-admin.ts";

async function handle(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const config = readSiteConfig();
  const { headers } = request;
  const reject = (status: number, extra: Record<string, string> = {}) => authResponse({ status, headers: extra, body: "" });
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
  if (headers.has("expect")) return reject(417, { Connection: "close" });
  if (new URL(request.url).search) return reject(400);
  const access = protectedSession(headers, config);
  if (access.refusal) return authResponse(access.refusal);
  const { id } = await params;
  return authResponse(await playerAdministration().submit({
    method: request.method, body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, { userId: access.userId, session: access.session, playerId: id, knownMember: access.directory.members.has(id) }));
}

export {
  handle as GET,
  handle as HEAD,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
  handle as OPTIONS,
};
