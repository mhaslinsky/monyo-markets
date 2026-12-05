import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSiteHandler, siteConfig } from "../src/site.ts";
import { siteCookies } from "@monyo-markets/site-server";
import { actionCsrf, balanceClient, redirectAfterActionWrite } from "@monyo-markets/site-server";
import { snapshotReader } from "@monyo-markets/site-server";
import { emptyState } from "@monyo-markets/contract";

test("the unlinked probe signs the verified member and rejects invalid forms", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-action-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  writeFileSync(join(dataDir, "state.json"), JSON.stringify(emptyState()));
  writeFileSync(join(dataDir, "directory.json"), JSON.stringify({
    version: 1, updatedAt: new Date().toISOString(), channel: "C123", memberIds: ["U123", "U456"],
  }));
  const secret = "fixture action secret".repeat(2);
  const key = hkdfSync("sha256", secret, "", "monyo action channel v1", 32);
  let calls = 0;
  let responseKind = "ok";
  const bot = createServer(async (request, response) => {
    calls++;
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/action");
    assert.equal(request.headers["x-action-signature"],
      createHmac("sha256", Buffer.from(key)).update("v1\nPOST\n/action\n").update(body).digest("hex"));
    const action = JSON.parse(body.toString());
    assert.deepEqual(Object.keys(action).sort(), ["actorId", "at", "kind", "requestId"]);
    assert.equal(action.actorId, "U123");
    assert.equal(action.kind, "balance");
    assert.match(action.requestId, /^[0-9a-f-]{36}$/);
    if (responseKind === "redirect") return response.writeHead(307, { Location: "/unexpected" }).end();
    if (responseKind === "refused") {
      return response.writeHead(403).end(JSON.stringify({ kind: "refused", text: "<Join>", internal: "private" }));
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ kind: "ok", player: { balance: 42 }, revision: 3 }));
  }).listen(0, "127.0.0.1");
  context.after(() => bot.close());
  await once(bot, "listening");

  const config = siteConfig({
    SITE_ORIGIN: "https://markets.example", SESSION_SECRET: "fixture session secret".repeat(2), PORT: "8080",
    DATA_DIR: dataDir, MARKET_CHANNEL_ID: "C123", SLACK_WORKSPACE_URL: "https://fixture.slack.com/",
    SLACK_CLIENT_ID: "client", SLACK_CLIENT_SECRET: "fixture", SLACK_TEAM_ID: "T123",
    ACTION_PORT: String((bot.address() as AddressInfo).port), ACTION_HOST: "127.0.0.1", ACTION_SECRET: secret,
  });
  const handle = createSiteHandler(config, { log() {} });
  const site = createServer(async (request, response) => {
    const result = await handle({ headers: request.headers, method: request.method, url: request.url, body: request });
    response.writeHead(result.status, result.headers).end(result.body);
  }).listen(0, "127.0.0.1");
  context.after(() => site.close());
  await once(site, "listening");
  config.host = `127.0.0.1:${(site.address() as AddressInfo).port}`;
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/probe/balance`;
  const sessionCookie = (userId: string, issuedAt = Date.now()) =>
    siteCookies(config.secret, () => issuedAt).session(userId).split(";")[0];
  const cookie = sessionCookie("U123");
  const otherMember = sessionCookie("U456");
  const headers = { host: config.host, cookie, origin: config.origin };
  async function formToken(session: string) {
    const form = await fetch(url, { headers: { ...headers, cookie: session } });
    assert.equal(form.status, 200);
    const token = /name="csrf" value="([^"]+)"/.exec(await form.text())?.[1];
    assert.ok(token && /^[0-9a-f]{64}$/.test(token));
    return token;
  }
  const token = await formToken(cookie);
  const otherToken = await formToken(sessionCookie("U123", Date.now() - 1000));
  assert.notEqual(otherToken, token);

  const post = (body: string, overrides = {}) => fetch(url, {
    method: "POST", headers: { ...headers, "content-type": "application/x-www-form-urlencoded", ...overrides },
    body, redirect: "manual",
  });
  assert.equal(await post("csrf=bad").then((response) => response.status), 403);
  assert.equal(await post(`csrf=${otherToken}`).then((response) => response.status), 403);
  const { origin: _origin, ...withoutOrigin } = headers;
  const missingOrigin = await fetch(url, {
    method: "POST", headers: { ...withoutOrigin, "content-type": "application/x-www-form-urlencoded" },
    body: `csrf=${token}`, redirect: "manual",
  });
  assert.equal(missingOrigin.status, 403);
  assert.equal((await post(`csrf=${token}`, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(`csrf=${token}&actorId=U456`)).status, 400);
  assert.equal((await post(`csrf=${token}`, { cookie: "" })).status, 401);
  const nonMember = sessionCookie("U789");
  const nonMemberToken = actionCsrf(config.secret).token(nonMember.split("=")[1]);
  assert.equal((await post(`csrf=${nonMemberToken}`, { cookie: nonMember })).status, 403);
  assert.equal(await post(`csrf=${token}`, { "sec-fetch-site": "same-site" }).then((response) => response.status), 403);
  assert.equal(await post(`csrf=${token}&csrf=${token}`).then((response) => response.status), 400);
  assert.equal(await post("csrf=" + "a".repeat(4096)).then((response) => response.status), 413);
  const streamedStatus = await new Promise<number | undefined>((resolve, reject) => {
    const streamed = httpRequest(url, {
      method: "POST",
      headers: { ...headers, "transfer-encoding": "chunked", "content-type": "application/x-www-form-urlencoded" },
    }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    streamed.on("error", reject);
    streamed.write(`csrf=${token}&padding=`);
    for (let chunk = 0; chunk < 3; chunk++) streamed.write("a".repeat(1024));
    streamed.end();
  });
  assert.equal(streamedStatus, 413);
  assert.equal(calls, 0);
  async function follow(result: Response, session = cookie) {
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), "/probe/balance");
    const flash = result.headers.getSetCookie()[0].split(";")[0];
    const page = await fetch(url, { headers: { ...headers, cookie: `${session}; ${flash}` } });
    assert.equal(page.status, 200);
    return page.text();
  }
  const result = await post(`csrf=${token}`);
  assert.match(result.headers.getSetCookie()[0],
    /^__Host-monyo_probe=[^;]+; Max-Age=15; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.match(await follow(result), /Balance: 42/);
  assert.doesNotMatch(await follow(result, otherMember), /Balance: 42|No player yet|Balance unavailable/);
  assert.equal(calls, 1);

  responseKind = "refused";
  const refusal = await follow(await post(`csrf=${token}`));
  assert.match(refusal, /&lt;Join&gt;/);
  assert.doesNotMatch(refusal, /private/);
  responseKind = "redirect";
  assert.match(await follow(await post(`csrf=${token}`)), /Balance unavailable/);
  assert.equal(calls, 3);
  responseKind = "ok";
  for (let count = 3; count < 8; count++) assert.equal((await post(`csrf=${token}`)).status, 303);
  const limited = await post(`csrf=${token}`);
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("retry-after") ?? "", /^\d+$/);
  assert.equal(calls, 8);
});

test("write redirects bypass the stat cache once and reject fallback revisions", async () => {
  const reads: boolean[] = [];
  const flash = (notice: string) => notice;
  const ready = await redirectAfterActionWrite(3, (force = false) => {
    reads.push(force);
    return { value: { ...emptyState(), revision: force ? 3 : 2 }, fallback: false };
  }, flash);
  assert.deepEqual(reads, [false, true]);
  assert.deepEqual(ready, { status: 303, body: "", headers: { Location: "/" } });
  const stale = await redirectAfterActionWrite(3, () => ({
    value: { ...emptyState(), revision: 3 }, fallback: true,
  }), flash);
  assert.deepEqual(stale.headers, { Location: "/", "Set-Cookie": "Catching up" });
});

test("snapshot reads can bypass an unchanged stat key and identify a parse fallback", (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-snapshot-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, "snapshot.json");
  const time = 1_700_000_000;
  writeFileSync(path, "1");
  utimesSync(path, time, time);
  const initial = statSync(path, { bigint: true });
  const snapshot = snapshotReader(path, (bytes) => JSON.parse(bytes.toString()), () => {});
  assert.deepEqual(snapshot.read(), { value: 1, fallback: false });
  writeFileSync(path, "2");
  utimesSync(path, time, time);
  const rewritten = statSync(path, { bigint: true });
  assert.deepEqual([rewritten.ino, rewritten.mtimeNs, rewritten.size], [initial.ino, initial.mtimeNs, initial.size]);
  assert.deepEqual(snapshot.read(), { value: 1, fallback: false });
  assert.deepEqual(snapshot.read(true), { value: 2, fallback: false });
  writeFileSync(path, "bad");
  assert.deepEqual(snapshot.read(), { value: 2, fallback: true });
});

test("revision waiting stops at two seconds or on the first fresh revision", async () => {
  for (const [arrivesAt, expectedTime] of [[Infinity, 2000], [150, 150]]) {
    let time = 0;
    const read = () => ({ value: { ...emptyState(), revision: time >= arrivesAt ? 3 : 2 }, fallback: false });
    const response = await redirectAfterActionWrite(3, read, (notice) => notice, {
      now: () => time,
      wait: async (ms) => {
        assert.ok(ms > 0 && time + ms <= 2000);
        time += ms;
      },
    });
    assert.equal(time, expectedTime);
    assert.deepEqual(response.headers, {
      Location: "/", ...(arrivesAt === Infinity ? { "Set-Cookie": "Catching up" } : {}),
    });
  }
});

test("the action client logs one sanitized timeout with the response status", async () => {
  const logs: string[] = [];
  const config = { url: new URL("http://127.0.0.1/action"), secret: "fixture action secret".repeat(2) };
  const probe = balanceClient(config, Date.now, (line) => logs.push(line), async () => {
    const response = new Response(null, { status: 503 });
    response.json = async () => { throw new DOMException("Fixture response body", "TimeoutError"); };
    return response;
  });
  assert.deepEqual(await probe("U123"), { kind: "outcome-unknown" });
  assert.deepEqual(logs, ["Bot action failed timeout status=503"]);
});
