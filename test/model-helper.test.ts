import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { createClaudeRunner, createModelServer } from "../apps/model-helper/server.ts";
import { createModelClient } from "../packages/contract/src/index.ts";

const input = { model: "haiku", system: "-system", prompt: "--prompt", maxTokens: 30 } as const;
const success = { stdout: JSON.stringify({ is_error: false, result: "ok" }), failed: false };
type RunClaude = Parameters<typeof createModelServer>[0]["runClaude"];

async function start(context: TestContext, runClaude: RunClaude, log = (_line: string) => {}) {
  const server = createModelServer({ token: "test", runClaude, log }).listen(0, "127.0.0.1");
  context.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/v1/complete`;
  return { url, post: (body: string, token = "test", signal?: AbortSignal) =>
    fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}` }, body, signal }) };
}

test("authenticates, validates and maps requests to Claude arguments", async context => {
  const calls: string[][] = [];
  const { post } = await start(context, async args => { calls.push(args); return success; });
  assert.equal((await post(JSON.stringify(input), "wrong")).status, 401);
  for (const invalid of [null, {}, { ...input, model: "opus" }, { ...input, maxTokens: 0 }, { ...input, extra: true }]) {
    assert.equal((await post(JSON.stringify(invalid))).status, 400);
  }
  assert.equal((await post("{")).status, 400);
  assert.equal((await post("x".repeat(65_537))).status, 413);
  assert.deepEqual(await (await post(JSON.stringify(input))).json(), { text: "ok" });
  assert.deepEqual(calls, [[
    "-p", "--output-format", "json", "--model", "claude-haiku-5-5", "--system-prompt=-system",
    "--tools", "", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--", "--prompt",
  ]]);
});

test("maps limits and exhausted failover to 429 and logs refusals as 502", async context => {
  const stdout = readFileSync(new URL("./fixtures/claude-limited.json", import.meta.url), "utf8");
  const resultError = (result: string) => ({ stdout: JSON.stringify({ is_error: true, result }) });
  const proxyError = 'API Error: 502 {"type":"error","error":{"type":"proxy_error","message":"Upstream error; see the proxy log"}}';
  const cases = [
    [{ stdout }, 429], [resultError("API Error: 429"), 429], [resultError("API Error: quota exceeded"), 429],
    [resultError(proxyError), 429], [{ stdout: "", stderr: proxyError }, 429],
    [resultError("API Error: gateway refused"), 502], [{ stdout: "", stderr: "Proxy rejected the connection" }, 502],
  ] as const;
  let reason: string | undefined;
  const outputs = cases.map(([output]) => output);
  const { post } = await start(context, async () => ({ ...outputs.shift()!, failed: true }), line => { reason = JSON.parse(line).reason; });
  for (const [, status] of cases) {
    const response = await post(JSON.stringify(input));
    assert.equal(response.status, status);
    const detail = status === 429 ? await response.json() : reason;
    assert.deepEqual(detail, status === 429 ? { limited: true } : "gateway refused");
  }
});

test("runs the configured launcher and logs a shim refusal as 502", async context => {
  const directory = mkdtempSync(join(tmpdir(), "monyo-launcher-test-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const launcher = join(directory, "claude.mts");
  writeFileSync(launcher, '#!/usr/bin/env node\nconsole.error("Claude gateway unavailable: preflight timed out");\nprocess.exitCode = 78;\n', { mode: 0o700 });
  const logs: string[] = [];
  const { post } = await start(context, createClaudeRunner(launcher), line => logs.push(line));
  const response = await post(JSON.stringify(input));
  assert.deepEqual([response.status, JSON.parse(logs[0]).reason], [502, "gateway refused"]);
});

test("maps invalid output, Claude errors, failed exits and timeouts to 502", async context => {
  const cases = [
    [{ ...success, stdout: "invalid JSON" }, "Claude request failed"],
    [{ ...success, stdout: '{"is_error":true,"result":"secret detail"}' }, "Claude failed"],
    [{ ...success, failed: true }, "Claude failed"],
    [{ ...success, failed: true, timedOut: true }, "Claude timed out"],
    [{ ...success, failed: true, timedOut: true, outputTooLarge: true }, "Claude output too large"],
  ] as const;
  const outputs = cases.map(([output]) => output);
  const { post } = await start(context, async () => outputs.shift()!);
  for (const [, error] of cases) {
    const response = await post(JSON.stringify(input));
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error });
  }
});

test("disconnect cancels a running Claude call", { timeout: 10_000 }, async context => {
  const entered = Promise.withResolvers<AbortSignal>();
  const disconnected = Promise.withResolvers<void>();
  const caller = new AbortController();
  const { post } = await start(context, async (_args, signal) => {
    entered.resolve(signal);
    await disconnected.promise;
    return success;
  }, line => { if (JSON.parse(line).outcome === "disconnected") disconnected.resolve(); });
  const request = post(JSON.stringify(input), "test", caller.signal);
  const signal = await entered.promise;
  caller.abort();
  await assert.rejects(request, { name: "AbortError" });
  await disconnected.promise;
  assert.equal(signal.aborted, true);
});

async function checkConcurrency(context: TestContext, cancelQueued: boolean) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const caller = new AbortController();
  const disconnected = Promise.withResolvers<void>();
  let closed = 0;
  let running = 0;
  let peak = 0;
  let started = 0;
  const { post } = await start(context, async () => {
    started++;
    peak = Math.max(peak, ++running);
    if (running === 2) entered.resolve();
    await release.promise;
    running--;
    return success;
  }, line => { if (JSON.parse(line).outcome === "disconnected" && ++closed === 10) disconnected.resolve(); });
  const body = JSON.stringify(input);
  const requests = [post(body), post(body)];
  try {
    await entered.promise;
    requests.push(...Array.from({ length: 11 }, () =>
      post(body, "test", caller.signal).catch(error => {
        if (error.name === "AbortError") return new Response(null, { status: 499 });
        throw error;
      })));
    assert.equal((await Promise.race(requests)).status, 503);
    if (cancelQueued) {
      caller.abort();
      await disconnected.promise;
    }
  } finally {
    release.resolve();
  }
  assert.deepEqual((await Promise.all(requests)).map(response => response.status).sort(),
    cancelQueued ? [200, 200, ...Array<number>(10).fill(499), 503]
      : [...Array<number>(12).fill(200), 503]);
  assert.equal(peak, 2);
  assert.equal(started, cancelQueued ? 2 : 12);
}

test("runs two requests and queues ten before returning 503", { timeout: 10_000 }, context =>
  checkConcurrency(context, false));
test("disconnect removes queued work before Claude starts", { timeout: 10_000 }, context =>
  checkConcurrency(context, true));

test("client returns ok, limited with reset, and error", async () => {
  const responses = [
    Response.json({ text: "ok" }),
    Response.json({ limited: true, resetsAt: "2026-12-08T02:00:00Z" }, { status: 429 }),
    Response.json({ error: "Claude timed out" }, { status: 502 }),
  ];
  const client = createModelClient({ baseUrl: "http://localhost", token: "test", fetch: async (url, init) => {
    assert.equal(String(url), "http://localhost/v1/complete");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test");
    assert.deepEqual(JSON.parse(String(init?.body)), input);
    return responses.shift()!;
  } });
  assert.deepEqual(await client.complete(input), { kind: "ok", text: "ok" });
  assert.deepEqual(await client.complete(input), { kind: "limited", resetsAt: "2026-12-08T02:00:00Z" });
  assert.deepEqual(await client.complete(input), { kind: "error", reason: "Claude timed out" });
});
