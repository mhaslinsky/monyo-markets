import { randomUUID } from "node:crypto";
import { createActionForm, patchNotes, signedAction } from "@monyo-markets/site-server";
import { authResponse, protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { currentSiteRequest } from "../../../instrumentation-node.ts";

async function handle(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const send = (status: number, headers: Record<string, string> = {}) => authResponse({ status, headers, body: "" });
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase() || new URL(request.url).search) return send(400);
  if (headers.has("expect")) return send(417, { Connection: "close" });
  const access = protectedSession(headers, config);
  if (access.refusal) return authResponse(access.refusal);
  if ((currentSiteRequest()?.method ?? request.method) !== "POST") return send(405, { Allow: "POST" });
  if (!config.action) return send(503);

  const fields = await createActionForm(config).read({
    body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, access.session);
  if (!(fields instanceof Map)) return authResponse(fields);
  const note = patchNotes.find(({ id }) => String(id) === fields.get("noteId"));
  if (fields.size !== 2 || !note) return send(400);
  try {
    const response = await signedAction(config.action, Date.now)({
      kind: "acknowledgeNotes", actorId: access.userId, requestId: randomUUID(), noteId: note.id,
    }, AbortSignal.timeout(2000));
    return send(response.ok && (await response.json())?.kind === "notesAcknowledged" ? 204 : 503);
  } catch {
    return send(503);
  }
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
