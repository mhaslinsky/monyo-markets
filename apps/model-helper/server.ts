import { execFile } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { ModelRequest } from "../../packages/contract/src/model-client.ts";

const bodyLimit = 64 * 1024;
const defaultLauncherPath = join(homedir(), ".claude/bin/claude-launch-shim.mts");

// TeamClaude sends this when account failover ends without a usable response.
// The helper maps it to 429 so Bonyo can show its retry message.
const teamClaudeUnavailable = "Upstream error; see the proxy log";

type ClaudeOutput = {
  stdout: string;
  stderr?: string;
  failed: boolean;
  timedOut?: boolean;
  outputTooLarge?: boolean;
};
type RunClaude = (args: string[], signal: AbortSignal) => Promise<ClaudeOutput>;

function shimRefused(stderr: string) {
  const requiredGatewayRefusal = /^(?:Claude gateway (?:route missing or invalid|unavailable)|Start Claude through Cairn|Claude executable unavailable)\b/m;
  return /^claude-shim: refusing to start;/m.test(stderr) ||
    requiredGatewayRefusal.test(stderr);
}

function gatewayRefused(message: string) {
  return /\b(?:gateway|proxy) (?:refused|rejected)\b/i.test(message);
}

function gatewayLimited(message: string) {
  return /\bhit your[^\n]*limit\b/i.test(message) ||
    /\b(?:rate[ _-]limit(?:ed|_error)?|quota (?:exceeded|exhausted))\b/i.test(message) ||
    message.includes(teamClaudeUnavailable) ||
    /\b(?:API Error:|HTTP(?:\/[\d.]+)?)\s*429\b/i.test(message);
}

function parseRequest(body: unknown): ModelRequest | undefined {
  if (typeof body !== "object" || body === null) return;
  const input = body as Record<string, unknown>;
  if ((input.model !== "haiku" && input.model !== "sonnet") ||
      typeof input.system !== "string" || input.system.includes("\0") ||
      typeof input.prompt !== "string" || input.prompt.includes("\0") ||
      ("maxTokens" in input && (typeof input.maxTokens !== "number" ||
        !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1)) ||
      Object.keys(input).some(key => !["model", "system", "prompt", "maxTokens"].includes(key))) return;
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
    const reply = (status: number, body: object, reason?: string) => {
      if (caller.signal.aborted || response.destroyed) return;
      replied = true;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
      log(JSON.stringify({ model, durationMs: Math.round(performance.now() - start), outcome: status, reason }));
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
        const output = await runClaude([
          "-p", "--output-format", "json", "--model", models[input.model],
          `--system-prompt=${input.system}`, "--tools", "", "--safe-mode",
          "--strict-mcp-config", "--no-session-persistence", "--", input.prompt,
        ], caller.signal);
        if (output.outputTooLarge) return reply(502, { error: "Claude output too large" });
        if (output.timedOut) return reply(502, { error: "Claude timed out" });
        if (output.failed && output.stderr) {
          if (shimRefused(output.stderr) || gatewayRefused(output.stderr)) {
            return reply(502, { error: "Claude request failed" }, "gateway refused");
          }
          if (gatewayLimited(output.stderr)) {
            return reply(429, { limited: true });
          }
        }
        const result = JSON.parse(output.stdout);
        if (result?.is_error === true && typeof result.result === "string") {
          if (gatewayRefused(result.result)) {
            return reply(502, { error: "Claude failed" }, "gateway refused");
          }
          if (gatewayLimited(result.result)) {
            return reply(429, { limited: true });
          }
        }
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

export function createClaudeRunner(launcherPath = defaultLauncherPath): RunClaude {
  // The launchd job starts with a system-only PATH.
  const env = {
    ...process.env,
    PATH: [dirname(process.execPath), join(homedir(), ".local/bin"), process.env.PATH]
      .filter(Boolean).join(delimiter),
  };
  return (args, signal) => runClaude(launcherPath, env, args, signal);
}

async function runClaude(launcherPath: string, env: NodeJS.ProcessEnv, args: string[], signal: AbortSignal): Promise<ClaudeOutput> {
  const cwd = await mkdtemp(join(tmpdir(), "monyo-model-"));
  try {
    signal.throwIfAborted();
    return await new Promise(resolve => {
      const child = execFile(launcherPath, args, {
        cwd, env, timeout: 60_000, killSignal: "SIGKILL",
      }, (error, stdout, stderr) => {
        signal.removeEventListener("abort", kill);
        resolve({
          stdout, stderr, failed: error !== null, timedOut: error?.killed,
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
    token, runClaude: createClaudeRunner(process.env.MODEL_HELPER_LAUNCHER_PATH), models: {
      haiku: process.env.MODEL_HELPER_HAIKU_MODEL ?? "claude-haiku-5-5",
      sonnet: process.env.MODEL_HELPER_SONNET_MODEL ?? "claude-sonnet-5-5",
    },
  }).listen(Number(process.env.MODEL_HELPER_PORT ?? "48765"), "127.0.0.1");
}
