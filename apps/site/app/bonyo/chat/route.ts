import { createModelClient } from "@monyo-markets/contract";
import { createBonyoChat } from "@monyo-markets/site-server";
import { bonyoFallback } from "../../../../../packages/site-server/src/bonyo-chat-shared.ts";
import { authResponse, protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { currentSiteRequest } from "../../../instrumentation-node.ts";
import { readState } from "../../../snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoBonyoChat?: ReturnType<typeof createBonyoChat> };

async function handle(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const log = currentSiteRequest()?.bonyoChat;
  function send(status: number, outcome: string, reply?: string, nap?: true, extra?: Record<string, string>) {
    if (log) log.outcome = outcome;
    return authResponse({
      status, headers: reply ? { "Content-Type": "application/json; charset=utf-8" } : extra ?? {},
      body: reply ? JSON.stringify(nap ? { reply, nap } : { reply }) : "",
    });
  }
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase()) return send(400, "host");
  if (headers.has("expect")) return send(417, "expect", undefined, undefined, { Connection: "close" });
  if (new URL(request.url).search) return send(400, "query");

  try {
    const chat = processState.monyoBonyoChat ??= createBonyoChat({
      origin: config.origin, readState,
      identify(headers) {
        const access = protectedSession(headers, config);
        return access.refusal ? { status: access.refusal.status } : { userId: access.userId };
      },
      complete: config.modelHelper && createModelClient(config.modelHelper).complete,
    });
    const { status, outcome, reply, nap, headers: extra } = await chat(request);
    return send(status, outcome, reply, nap, extra);
  } catch {
    return send(200, "error", bonyoFallback);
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
