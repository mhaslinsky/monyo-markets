import { createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import type { State } from "@monyo-markets/contract";

const FORM_LIMIT = 2048;
const FORM_TIMEOUT = 2000;
const ACTION_TIMEOUT = 2000;
const WINDOW_MS = 60_000;
const USER_LIMIT = 8;
const MAP_LIMIT = 4096;

export function siteActionConfig(env: NodeJS.ProcessEnv, sessionSecret: string) {
  const host = env.ACTION_HOST?.trim() ?? "monyo-smoke";
  const port = env.ACTION_PORT?.trim();
  const secret = env.ACTION_SECRET?.trim();
  if (port === undefined && secret === undefined && env.ACTION_HOST === undefined) return;
  if (!port || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("ACTION_PORT must be a valid port");
  }
  if (!secret || Buffer.byteLength(secret) < 32 || secret === sessionSecret) {
    throw new Error("ACTION_SECRET must be at least 32 bytes and distinct from SESSION_SECRET");
  }
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)) throw new Error("Invalid ACTION_HOST");
  return { url: new URL(`http://${host}:${port}/action`), secret };
}

type ActionFailure = "network" | "timeout" | "bad-response" | "refused" | "failed" | "outcome-unknown";

export function balanceClient(
  config: NonNullable<ReturnType<typeof siteActionConfig>>, now: () => number,
  log: (line: string) => void, fetchAction = fetch,
) {
  function recordFailure(type: ActionFailure, status?: number) {
    log(`Bot action failed ${type}${status === undefined ? "" : ` status=${status}`}`);
  }
  const key = Buffer.from(hkdfSync("sha256", config.secret, "", "monyo action channel v1", 32));
  const url = config.url.href;
  return async (actorId: string) => {
    const body = JSON.stringify({ kind: "balance", actorId, requestId: randomUUID(), at: now() });
    const signature = createHmac("sha256", key).update("v1\nPOST\n/action\n").update(body).digest("hex");
    const signal = AbortSignal.timeout(ACTION_TIMEOUT);
    let response: Response | undefined;
    try {
      response = await fetchAction(url, {
        method: "POST", redirect: "error", signal, body,
        headers: { "Content-Type": "application/json", "X-Action-Signature": signature },
      });
      const result = await response.json();
      if (response.ok && result?.kind === "ok" && Number.isSafeInteger(result.revision) && result.revision >= 0) {
        const balance: unknown = result.player === null ? null : result.player?.balance;
        if (balance === null || (typeof balance === "number" && Number.isSafeInteger(balance))) {
          return { kind: "ok" as const, balance, revision: result.revision as number };
        }
      }
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        recordFailure("refused", response.status);
        const retryAfter = response.headers.get("Retry-After");
        return {
          kind: "refused" as const, text: result.text, status: response.status,
          retryAfter: retryAfter && /^\d{1,5}$/.test(retryAfter) ? retryAfter : "1",
        };
      }
      if (result?.kind === "failed") {
        recordFailure("failed", response.status);
        return { kind: "failed" as const };
      }
      recordFailure(result?.kind === "outcome-unknown" ? "outcome-unknown" : "bad-response", response.status);
    } catch (error) {
      const timedOut = signal.aborted || (error instanceof DOMException && error.name === "TimeoutError");
      recordFailure(timedOut ? "timeout" : response ? "bad-response" : "network", response?.status);
    }
    return { kind: "outcome-unknown" as const };
  };
}

export function actionCsrf(secret: string) {
  const key = Buffer.from(hkdfSync("sha256", secret, "", "monyo site csrf v1", 32));
  const token = (cookie: string) => createHmac("sha256", key).update("action-form:").update(cookie).digest("hex");
  return {
    token,
    valid(cookie: string, supplied: string | undefined) {
      return supplied !== undefined && /^[0-9a-f]{64}$/.test(supplied) &&
        timingSafeEqual(Buffer.from(supplied, "hex"), Buffer.from(token(cookie), "hex"));
    },
  };
}

export function readActionForm(request: IncomingMessage): Promise<Map<string, string> | 400 | 408 | 413 | 415> {
  if (!/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/i.test(request.headers["content-type"] ?? "")) {
    return Promise.resolve(415);
  }
  if (Number(request.headers["content-length"]) > FORM_LIMIT) return Promise.resolve(413);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timeout = setTimeout(() => finish(408), FORM_TIMEOUT);

    function finish(result: Map<string, string> | 400 | 408 | 413) {
      if (result === 408) request.pause();
      clearTimeout(timeout);
      request.off("data", collect).off("end", parse).off("close", abort);
      resolve(result);
    }

    function abort() {
      finish(400);
    }

    function collect(chunk: Buffer) {
      size += chunk.length;
      if (size > FORM_LIMIT) {
        request.pause();
        finish(413);
      } else chunks.push(chunk);
    }

    function parse() {
      const fields = new Map<string, string>();
      try {
        const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
        for (const field of body.split("&")) {
          const separator = field.indexOf("=");
          if (separator < 1) return finish(400);
          const name = decodeURIComponent(field.slice(0, separator).replaceAll("+", " "));
          const value = decodeURIComponent(field.slice(separator + 1).replaceAll("+", " "));
          if (fields.has(name)) return finish(400);
          fields.set(name, value);
        }
        finish(fields);
      } catch {
        finish(400);
      }
    }

    request.on("data", collect).once("end", parse).once("close", abort);
  });
}

export function actionThrottle(now: () => number) {
  const counts = new Map<string, number>();
  let windowEnds = 0;
  return (actorId: string) => {
    const time = now();
    if (time >= windowEnds) {
      counts.clear();
      windowEnds = time + WINDOW_MS;
    }
    const count = counts.get(actorId);
    if (count === USER_LIMIT || (count === undefined && counts.size >= MAP_LIMIT)) {
      return Math.max(1, Math.min(60, Math.ceil((windowEnds - time) / 1000)));
    }
    counts.set(actorId, (count ?? 0) + 1);
    return 0;
  };
}

type RevisionReader = (force?: boolean) => { value: State; fallback: boolean };
export async function redirectAfterActionWrite(
  revision: number, read: RevisionReader, flash: (notice: string) => string,
  { now = () => performance.now(), wait = delay }: { now?: () => number; wait?: (ms: number) => Promise<unknown> } = {},
) {
  const deadline = now() + 2000;
  let snapshot = read();
  if (!snapshot.fallback && (snapshot.value.revision ?? 0) < revision) snapshot = read(true);
  while (!snapshot.fallback && (snapshot.value.revision ?? 0) < revision) {
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await wait(Math.min(50, remaining));
    snapshot = read();
  }
  const caughtUp = !snapshot.fallback && (snapshot.value.revision ?? 0) >= revision;
  return {
    status: 303, body: "",
    headers: { Location: "/", ...(caughtUp ? {} : { "Set-Cookie": flash("Catching up") }) },
  };
}
