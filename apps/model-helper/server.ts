import { execFile } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelRequest } from "../../packages/contract/src/model-client.ts";

const bodyLimit = 64 * 1024;

type ClaudeOutput = { stdout: string; failed: boolean; timedOut?: boolean; outputTooLarge?: boolean };
type RunClaude = (args: string[], signal: AbortSignal, timeoutMs: number) => Promise<ClaudeOutput>;
const webTools = "WebSearch,WebFetch";

function parseRequest(body: unknown): ModelRequest | undefined {
  if (typeof body !== "object" || body === null) return;
  const input = body as Record<string, unknown>;
  if ((input.model !== "haiku" && input.model !== "sonnet") ||
      typeof input.system !== "string" || input.system.includes("\0") ||
      typeof input.prompt !== "string" || input.prompt.includes("\0") ||
      ("maxTokens" in input && (typeof input.maxTokens !== "number" ||
        !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1)) ||
      ("web" in input && typeof input.web !== "boolean") ||
      Object.keys(input).some(key => !["model", "system", "prompt", "maxTokens", "web"].includes(key))) return;
  return input as ModelRequest;
}

async function readRequest(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > bodyLimit) return { tooLarge: true } as const;
    chunks.push(chunk);
  }
  try {
    return { input: parseRequest(JSON.parse(Buffer.concat(chunks).toString("utf8"))) };
  } catch {
    return {};
  }
}

export function createModelServer({
  token, runClaude, models = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5" },
  log = console.log,
}: { token: string; runClaude: RunClaude; models?: Record<ModelRequest["model"], string>; log?: (line: string) => void }) {
  if (!token) throw new Error("Model helper token file is empty");
  const expected = Buffer.from(`Bearer ${token}`);
  const waiting: (() => void)[] = [];
  let active = 0;

  return createServer(async (request, response) => {
    const start = performance.now();
    let model = "unknown";
    let replied = false;
    const caller = new AbortController();
    response.once("close", () => {
      if (replied) return;
      caller.abort();
      log(JSON.stringify({ model, durationMs: Math.round(performance.now() - start), outcome: "disconnected" }));
    });
    const reply = (status: number, body: object) => {
      if (caller.signal.aborted || response.destroyed) return;
      replied = true;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
      log(JSON.stringify({ model, durationMs: Math.round(performance.now() - start), outcome: status }));
    };
    if (request.method === "GET" && request.url === "/healthz") return reply(200, { ok: true });
    if (request.method !== "POST" || request.url !== "/v1/complete") return reply(404, { error: "Not found" });
    const authorization = Buffer.from(request.headers.authorization ?? "");
    if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
      return reply(401, { error: "Unauthorized" });
    }

    try {
      const { input, tooLarge } = await readRequest(request);
      if (tooLarge) {
        response.setHeader("connection", "close");
        return reply(413, { error: "Request too large" });
      }
      if (!input) return reply(400, { error: "Invalid request" });
      model = input.model;
      if (response.destroyed) return;
      if (active < 2) {
        active++;
      } else {
        if (waiting.length >= 10) return reply(503, { error: "Queue full" });
        const admitted = await new Promise<boolean>(resolve => {
          const cancel = () => {
            waiting.splice(waiting.indexOf(admit), 1);
            resolve(false);
          };
          const admit = () => {
            caller.signal.removeEventListener("abort", cancel);
            resolve(true);
          };
          waiting.push(admit);
          caller.signal.addEventListener("abort", cancel, { once: true });
        });
        if (!admitted) return;
      }

      try {
        if (caller.signal.aborted || response.destroyed) return;
        const tools = input.web
          ? ["--tools", webTools, "--allowedTools", webTools, "--permission-mode", "dontAsk"]
          : ["--tools", ""];
        const output = await runClaude([
          "-p", "--output-format", "json", "--model", models[input.model],
          `--system-prompt=${input.system}`, ...tools, "--safe-mode",
          "--strict-mcp-config", "--no-session-persistence", "--", input.prompt,
        ], caller.signal, input.web ? 115_000 : 60_000);
        if (output.outputTooLarge) return reply(502, { error: "Claude output too large" });
        if (output.timedOut) return reply(502, { error: "Claude timed out" });
        const result = JSON.parse(output.stdout);
        if (result?.is_error === true && typeof result.result === "string" &&
            /hit your[^\n]*limit/i.test(result.result)) return reply(429, { limited: true });
        if (output.failed || result?.is_error !== false || typeof result.result !== "string") {
          return reply(502, { error: "Claude failed" });
        }
        return reply(200, { text: result.result });
      } finally {
        const next = waiting.shift();
        if (next) next();
        else active--;
      }
    } catch {
      return reply(502, { error: "Claude request failed" });
    }
  });
}

async function runClaude(args: string[], signal: AbortSignal, timeoutMs: number): Promise<ClaudeOutput> {
  const cwd = await mkdtemp(join(tmpdir(), "monyo-model-"));
  try {
    signal.throwIfAborted();
    return await new Promise(resolve => {
      const child = execFile(join(homedir(), ".local/bin/claude"), args, {
        cwd, timeout: timeoutMs, killSignal: "SIGKILL",
      }, (error, stdout) => {
        signal.removeEventListener("abort", kill);
        resolve({
          stdout, failed: error !== null, timedOut: error?.killed,
          outputTooLarge: error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
        });
      });
      const kill = () => child.kill("SIGKILL");
      signal.addEventListener("abort", kill, { once: true });
      child.stdin?.on("error", () => {});
      child.stdin?.end();
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const tokenFile = process.env.MODEL_HELPER_TOKEN_FILE;
  if (!tokenFile) throw new Error("MODEL_HELPER_TOKEN_FILE is required");
  const token = (await readFile(tokenFile, "utf8")).trim();
  createModelServer({
    token, runClaude, models: {
      haiku: process.env.MODEL_HELPER_HAIKU_MODEL ?? "claude-haiku-5-5",
      sonnet: process.env.MODEL_HELPER_SONNET_MODEL ?? "claude-sonnet-5-5",
    },
  }).listen(Number(process.env.MODEL_HELPER_PORT ?? "48765"), "127.0.0.1");
}
