import { createModelClient } from "@monyo-markets/contract";
import { createBonyoChat } from "@monyo-markets/site-server";
import { bonyoFallback } from "../../../../../packages/site-server/src/bonyo-chat-shared.ts";
import { authResponse, protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { currentSiteRequest } from "../../../instrumentation-node.ts";
import { readState } from "../../../snapshots.ts";
import { tradeActions } from "../../../trades.ts";

const processState = globalThis as typeof globalThis & { monyoBonyoChat?: ReturnType<typeof createBonyoChat> };
type ChatResponse = Awaited<ReturnType<ReturnType<typeof createBonyoChat>>>;

async function handle(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const log = currentSiteRequest()?.bonyoChat;
  function send({ status, outcome, reply, nap, card, headers: extra }: ChatResponse) {
    if (log) log.outcome = outcome;
    return authResponse({
      status, headers: reply ? { "Content-Type": "application/json; charset=utf-8" } : extra ?? {},
      body: reply ? JSON.stringify({ reply, nap, card }) : "",
    });
  }
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase()) return send({ status: 400, outcome: "host" });
  if (headers.has("expect")) return send({ status: 417, outcome: "expect", headers: { Connection: "close" } });
  if (new URL(request.url).search) return send({ status: 400, outcome: "query" });

  try {
    const actions = tradeActions(config);
    const chat = processState.monyoBonyoChat ??= createBonyoChat({
      origin: config.origin, readState,
      identify(headers) {
        const access = protectedSession(headers, config);
        return access.refusal ? { status: access.refusal.status } : { userId: access.userId, session: access.session };
      },
      complete: config.modelHelper && createModelClient(config.modelHelper).complete,
      trades: actions && { secret: config.secret, actions },
    });
    return send(await chat(request));
  } catch {
    return send({ status: 500, outcome: "error", reply: bonyoFallback });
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
