import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Player } from "@monyo-markets/contract";
import type { SiteReply, SiteTrade } from "../engine/index.ts";
import { UnconfirmedSaveError } from "../storage/index.ts";

const maxBody = 1024;
const maxAge = 30_000;
const futureSkew = 3_000;
const replayLimit = 2000;
const path = "/action";

type Config = { secret: string; port: number };
type Balance = { player: Player | null; revision: number };
type Result = ({ kind: "ok" } & Balance) | SiteReply["body"] | { kind: "refused"; text: string };
type Base = { actorId: string; requestId: string; at: number };
type Action = Base & ({ kind: "balance" } | SiteTrade);

type Services = {
  now: () => number;
  startedAt: number;
  checkMember: (actorId: string) => Promise<"member" | "absent" | "unavailable">;
  readBalance: (actorId: string) => Balance;
  trade: (actorId: string, requestId: string, digest: string, action: SiteTrade) => SiteReply | { status: 409 };
};

export function actionConfig(env: NodeJS.ProcessEnv): Config | undefined {
  const secret = env.ACTION_SECRET?.trim();
  const port = env.ACTION_PORT?.trim();
  const sessionSecret = env.SESSION_SECRET?.trim();
  if (secret === undefined && port === undefined) return;
  if (!secret || Buffer.byteLength(secret) < 32 || secret === sessionSecret) {
    throw new Error("ACTION_SECRET must be at least 32 bytes and distinct from SESSION_SECRET");
  }
  if (!port || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65_535) {
    throw new Error("ACTION_PORT must be a valid port");
  }
  return { secret, port: Number(port) };
}

function signed(request: IncomingMessage, body: Buffer, key: Buffer) {
  const signature = request.headers["x-action-signature"];
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", key).update(`v1\n${request.method}\n${request.url}\n`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const payloadFields = { balance: [], quote: ["marketId", "trade", "side", "amount"], confirm: ["quoteId"] } as const;

function validPayload(value: Record<string, unknown>) {
  if (value.kind === "confirm") return typeof value.quoteId === "string" && uuid.test(value.quoteId);
  if (value.kind !== "quote") return true;
  const { marketId, trade, side, amount } = value;
  return typeof marketId === "string" && uuid.test(marketId) && (trade === "buy" || trade === "sell")
    && typeof side === "string" && side.length > 0 && side.length <= 40 && side === side.trim()
    && Number.isSafeInteger(amount) && (amount as number) > 0;
}

function parseAction(body: Buffer): Action | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    if (typeof record.kind !== "string" || !Object.hasOwn(payloadFields, record.kind)) return;
    const fields = ["kind", "actorId", "requestId", "at", ...payloadFields[record.kind as Action["kind"]]];
    if (Object.keys(record).length !== fields.length || !fields.every((field) => Object.hasOwn(record, field))) return;
    if (typeof record.actorId === "string" && /^[UW][A-Z0-9]{1,31}$/.test(record.actorId)
      && typeof record.requestId === "string" && uuid.test(record.requestId)
      && Number.isSafeInteger(record.at) && validPayload(record)) {
      return record as Action;
    }
  } catch {
    return;
  }
}

function siteTrade(action: Exclude<Action, { kind: "balance" }>): SiteTrade {
  if (action.kind === "confirm") return { kind: "confirm", quoteId: action.quoteId };
  const { marketId, trade, side, amount } = action;
  return { kind: "quote", marketId, trade, side, amount };
}

/** Binds a stored website result to its actor and payload; `at` and requestId are left out so retries match. */
export function requestDigest(actorId: string, trade: SiteTrade): string {
  return createHash("sha256").update(JSON.stringify([actorId, trade])).digest("hex");
}

export async function startActionListener(config: Config, services: Services) {
  const key = Buffer.from(hkdfSync("sha256", config.secret, "", "monyo action channel v1", 32));
  const claims = new Map<string, number>();
  const actors = new Map<string, number>();
  let windowEnds = 0;
  let count = 0;
  let now = services.startedAt;

  async function handle(request: IncomingMessage, response: ServerResponse) {
    function send(status: number, result: Result) {
      response.writeHead(status, { "Content-Type": "application/json", Connection: "close" });
      response.end(JSON.stringify(result));
    }

    const refuse = (status: number, text: string) => send(status, { kind: "refused", text });
    const throttle = (retryMs: number) => {
      response.setHeader("Retry-After", Math.max(1, Math.ceil(retryMs / 1000)));
      refuse(429, "Try again shortly.");
    };

    if (request.method !== "POST" || request.url !== path) return refuse(404, "Action not found.");
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers["content-type"] ?? "")) {
      return refuse(415, "Send JSON.");
    }

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > maxBody) return refuse(413, "Request too large.");
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    if (!signed(request, body, key)) return refuse(401, "Invalid signature.");
    const action = parseAction(body);
    if (!action) return refuse(400, "Invalid action.");

    now = Math.max(now, services.now());
    const { actorId, requestId, at } = action;
    if (at < services.startedAt + futureSkew || at < now - maxAge || at > now + futureSkew) {
      return refuse(401, "Request outside time window.");
    }

    if (now >= windowEnds) {
      windowEnds = now + 1000;
      count = 0;
      actors.clear();
    }
    const actorCount = actors.get(actorId) ?? 0;
    if (count >= 60 || actorCount >= 8) return throttle(windowEnds - now);
    count++;
    actors.set(actorId, actorCount + 1);

    for (const [id, expiresAt] of claims) {
      if (expiresAt < now) claims.delete(id);
    }
    if (claims.has(requestId)) return refuse(409, "Request already used.");
    if (claims.size >= replayLimit) return throttle(maxAge + futureSkew);
    claims.set(requestId, at + maxAge);

    try {
      const member = await services.checkMember(actorId).catch(() => "unavailable");
      if (member === "unavailable") return refuse(503, "Membership unavailable.");
      if (member === "absent") return refuse(403, "Join #monyo-markets to play.");
      if (action.kind === "balance") return send(200, { kind: "ok", ...services.readBalance(actorId) });
      const trade = siteTrade(action);
      const outcome = services.trade(actorId, requestId, requestDigest(actorId, trade), trade);
      if (outcome.status === 409) return refuse(409, "Request already used.");
      send(outcome.status, outcome.body);
    } finally {
      // Trades are deduplicated by the stored result, so a finished trade id may be retried.
      if (action.kind !== "balance") claims.delete(requestId);
    }
  }

  const server = createServer({
    requestTimeout: 3000, headersTimeout: 2000, connectionsCheckingInterval: 500,
  }, (request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (response.destroyed || response.headersSent) return;
      response.writeHead(500, { "Content-Type": "application/json", Connection: "close" });
      response.end(JSON.stringify({ kind: error instanceof UnconfirmedSaveError ? "outcome-unknown" : "failed" }));
    });
  });
  server.maxConnections = 64;
  server.setTimeout(3000, (socket) => socket.destroy());
  const listening = once(server, "listening");
  server.listen(config.port);
  await listening;
  server.on("error", (error) => console.error("Action listener error", error));
  return server;
}
