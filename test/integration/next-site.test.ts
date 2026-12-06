import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, hkdfSync } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer, request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { parse } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { emptyState } from "@monyo-markets/contract";
import { legacySiteHeaders, PROBE_COOKIE, SESSION_COOKIE, signedCookies, STATE_COOKIE } from "@monyo-markets/site-server";
import { createSiteHandler, siteConfig } from "../../src/site.ts";
import { authNonce, authOrigin, authSecret, authTime, fixtureSlackFetch, slack } from "../fixtures/slack-auth.ts";

const root = join(import.meta.dirname, "../..");
const site = join(root, "apps/site");
const host = "127.0.0.1";
const timeout = 120_000;
const headers = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000",
  "referrer-policy": "same-origin",
};

function checkHtml(path: string, node: DefaultTreeAdapterTypes.Node) {
  if ("tagName" in node) {
    assert.notEqual(node.tagName, "style", `${path}: inline <style>`);
    if (node.tagName === "script") assert.ok(node.attrs.some(attr => attr.name === "src" && attr.value), `${path}: inline <script>`);
    for (const attr of node.attrs) assert.doesNotMatch(attr.name, /^(style$|on)/i, `${path}: inline ${attr.name} on <${node.tagName}>`);
  }
  if ("content" in node) checkHtml(path, node.content);
  if ("childNodes" in node) for (const child of node.childNodes) checkHtml(path, child);
}

test("standalone Next site serves CSP-safe streams, errors and endpoints without Server Actions", { timeout }, async context => {
  const home = mkdtempSync(join(tmpdir(), "monyo-next-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, NEXT_TELEMETRY_DISABLED: "1" };
  const build = spawnSync(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "build"], {
    cwd: site, env: { ...env, PATH: process.env.PATH, MONYO_SITE_TEST_BUILD: "1" }, encoding: "utf8", timeout,
  });
  assert.equal(build.status, 0, build.error?.message ?? build.stdout + build.stderr);
  context.diagnostic(build.stdout.trim());
  const standalone = join(site, ".next/standalone/apps/site");
  const manifest = JSON.parse(readFileSync(join(standalone, ".next/server/server-reference-manifest.json"), "utf8"));
  assert.deepEqual(manifest.node, {});
  assert.deepEqual(manifest.edge, {});
  cpSync(join(site, ".next/static"), join(standalone, ".next/static"), { recursive: true });
  cpSync(join(site, "public"), join(standalone, "public"), { recursive: true });

  const reservation = createServer().listen(0, host);
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address === "object");
  const { port } = address;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const authEnv = {
    PORT: String(port), SITE_ORIGIN: authOrigin, SLACK_WORKSPACE_URL: "https://fixture.slack.com/",
    SLACK_CLIENT_ID: slack.clientId, SLACK_CLIENT_SECRET: slack.clientSecret, SLACK_TEAM_ID: slack.teamId,
    SESSION_SECRET: authSecret, DATA_DIR: home, MARKET_CHANNEL_ID: "C123",
  };
  writeFileSync(join(home, "state.json"), JSON.stringify(emptyState()));
  const writeDirectory = (channel = "C123", updatedAt = authTime) => writeFileSync(join(home, "directory.json"), JSON.stringify({
    version: 1, updatedAt: new Date(updatedAt).toISOString(), channel, memberIds: ["U123"],
  }));
  writeDirectory();
  const config = siteConfig(authEnv);
  const legacy = createSiteHandler(config, { now: () => authTime, fetchToken: fixtureSlackFetch, log: () => {} });
  const signer = signedCookies(authSecret, () => authTime);
  const stateCookie = signer.sign(STATE_COOKIE, { state: "fixture-state", nonce: authNonce }, 600).split(";")[0];
  const memberCookie = signer.sign(SESSION_COOKIE, { userId: "U123" }, 43_200).split(";")[0];
  const nonmemberCookie = signer.sign(SESSION_COOKIE, { userId: "U456" }, 43_200).split(";")[0];
  const callback = "/auth/callback?code=member&state=fixture-state";
  const denied = callback.replace("=member", "=nonmember");
  const callbackHeaders = { host: config.host, cookie: stateCookie };
  const legacyCookies = async (url: string, status: number) => {
    const response = await legacy({ url, method: "GET", headers: callbackHeaders });
    assert.equal(response.status, status);
    const cookies = response.headers["Set-Cookie"];
    assert.ok(Array.isArray(cookies) && cookies.length === 2);
    return cookies;
  };
  const entry = join(standalone, "server.js");
  const startup = ["--import", join(standalone, "validate-startup.ts"), entry];
  for (const [name, value, message] of [
    ["SESSION_SECRET", undefined, "SESSION_SECRET is required"], ["PORT", undefined, "PORT is required"],
    ["PORT", "3000invalid", "Invalid PORT"], ["SITE_ORIGIN", "invalid", "SITE_ORIGIN must be an HTTPS origin"],
  ] as const) {
    const failed = spawnSync(process.execPath, name === "SESSION_SECRET" ? [entry] : startup, {
      cwd: standalone, env: { ...env, ...authEnv, HOSTNAME: host, [name]: value }, encoding: "utf8", timeout,
    });
    assert.ok(failed.status === 1 && failed.stderr.includes(message), failed.error?.message ?? `Exit ${failed.status}: ${failed.stderr}`);
    context.diagnostic(`Boot exit ${failed.status}: ${message}`);
  }
  async function startServer(extraEnv = {}) {
    const server = spawn(process.execPath, ["--import", join(root, "test/fixtures/next-slack-fetch.ts"), ...startup], {
      cwd: standalone, env: { ...env, ...authEnv, ...extraEnv, HOSTNAME: host }, stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = once(server, "close");
    const stop = async () => { server.kill("SIGKILL"); await closed; };
    context.after(stop);
    server.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    server.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    const output = createInterface({ input: server.stdout });
    for await (const line of output) {
      if (line.includes("Ready in")) { server.stdout.resume(); return { stop, pid: server.pid }; }
    }
    assert.fail(stderr);
  }
  let stderr = "";
  let stdout = "";
  const disabled = await startServer();
  const staticChunk = readdirSync(join(site, ".next/static/chunks")).find(name => name.endsWith(".js"));

  async function requestRaw(path: string, headers?: Record<string, string>, method?: string, body?: string, finish = true) {
    const request = httpRequest({ host, port, path, headers: { host: config.host, ...headers }, method, signal: context.signal });
    if (finish) request.end(body);
    else request.write(body ?? "");
    const [incoming] = await once(request, "response") as [IncomingMessage];
    const responseHeaders = new Headers();
    for (const [name, values] of Object.entries(incoming.headersDistinct)) {
      for (const value of values ?? []) responseHeaders.append(name, value);
    }
    const bodyText = await text(incoming);
    return new Response(bodyText || null, { status: incoming.statusCode, headers: responseHeaders });
  }

  for (const [method, cookie] of [["GET", ""], ["GET", memberCookie], ["HEAD", ""], ["POST", ""], ["OPTIONS", ""]]) {
    const url = "/favicon.ico";
    const { status, body, headers } = await legacy({ url, method, headers: { host: config.host, cookie } });
    await context.test(`favicon ${method} ${cookie ? "signed-in" : "signed-out"} matches legacy ${status}`, async () => {
      const response = await requestRaw(url, { cookie }, method);
      assert.deepEqual([response.status, await response.text()], [status, body]);
      for (const [name, value] of Object.entries(headers)) assert.equal(response.headers.get(name), value, name);
    });
  }

  const quotaHeaders = { host: config.host, "cf-connecting-ip": "192.0.2.15" };
  const legacySignIn = await legacy({ url: "/", method: "GET", headers: { ...quotaHeaders, accept: "text/html" } });
  const routes: {
    path: string; status: number; type?: RegExp; expected?: string | RegExp;
    location?: string | null; cache?: string; raw?: boolean; frameworkRedirect?: boolean; headers?: Record<string, string>;
    method?: string; requestBody?: string; cookies?: string[]; allow?: string;
  }[] = [
    { path: "/", status: 200, type: /^text\/html/, expected: /<link rel="stylesheet" href="\/site\.css"\/>[\s\S]*<p>Loading markets…<\/p>[\s\S]*<p>Markets are coming soon\.<\/p><\/main><\/div><\/div><template data-rci/ },
    { path: "/?private-query-marker=secret", status: legacySignIn.status, type: /^text\/html/, expected: legacySignIn.body, cookies: [], headers: { ...quotaHeaders, accept: "text/html" } },
    { path: "/site.css", status: 200, type: /^text\/css/, expected: readFileSync(join(site, "public/site.css"), "utf8") },
    { path: "/missing-page", status: 404, type: /^text\/html/, expected: /<h1>Page not found<\/h1>/ },
    { path: "/healthz", status: 200, type: /^text\/plain/, expected: "ok" },
    { path: "/robots.txt", status: 200, type: /^text\/plain/, expected: "User-agent: *\nDisallow: /\n" },
    { path: `/_next/static/chunks/${staticChunk}`, status: 200, cache: "public, max-age=31536000, immutable", headers: { cookie: "" } },
    { path: "/", status: 200, type: /^text\/x-component/, expected: /Markets are coming soon\./, headers: { RSC: "1" } },
    { path: "/stream-error", status: 200, type: /^text\/html/, expected: /<p>Stream error fixture<\/p>[\s\S]*<template data-rxi/ },
    { path: "/server-error", status: 500 },
    { path: "/healthz/?probe=1", status: 308, location: "/healthz?probe=1" },
    { path: "/healthz/?probe=1", status: 400, location: null, raw: true, headers: { Host: "untrusted.example" } },
    { path: "/healthz/?probe=one%20two&mark=~", status: 308, location: "/healthz?probe=one%20two&mark=~" },
    { path: "//evil.com/", status: 308, location: "/evil.com/", frameworkRedirect: true },
    { path: "/\\evil.com/", status: 308, location: "/evil.com/", frameworkRedirect: true },
    { path: "/healthz///?probe=1", status: 308, location: "/healthz/?probe=1", frameworkRedirect: true },
    { path: "/%2Fevil.com/", status: 400, location: null, raw: true },
    { path: "/%5Cevil.com/", status: 400, location: null, raw: true },
    { path: "/%09/evil.example/", status: 400, location: null, raw: true },
    { path: "/%0A/evil.example/", status: 400, location: null, raw: true },
    { path: "/%20/evil.example/", status: 400, location: null, raw: true },
    { path: "/a%5Cb/", status: 400, location: null, raw: true },
    { path: "/caf%C3%A9/", status: 308, location: "/caf%C3%A9", raw: true, headers: { cookie: memberCookie } },
    { path: "/trailing-slash", status: 404, location: null, cache: "private, no-store", headers: { "x-monyo-trailing-slash-location": "/healthz" } },
    { path: "/500", status: 500, type: /^text\/html/, expected: /<h1>Something went wrong<\/h1>/ },
    { path: "/_global-error", status: 500, type: /^text\/html/, expected: /<h1>Something went wrong<\/h1>/ },
    { path: "/auth/start", status: 302, headers: { host: config.host } },
    { path: "/auth/start", status: 401, headers: { ...quotaHeaders, "sec-purpose": "prefetch" }, cookies: [] },
    { path: "/auth/start", status: 401, headers: { ...quotaHeaders, "sec-fetch-mode": "cors" }, cookies: [] },
    { path: "/auth/logout", method: "OPTIONS", status: 401, headers: { host: config.host } },
    { path: callback, method: "POST", status: 405, allow: "GET", type: /^text\/html/, expected: /Try again/, headers: callbackHeaders },
    { path: callback, status: 302, location: "/", headers: callbackHeaders, cookies: await legacyCookies(callback, 302) },
    { path: denied, status: 403, type: /^text\/html/, expected: /You need to be in #monyo-markets/,
      headers: callbackHeaders, cookies: await legacyCookies(denied, 403) },
    { path: callback, status: 400, type: /^text\/html/, expected: /Try again/, cookies: [],
      headers: { host: config.host, cookie: `${stateCookie}; ${stateCookie}` } },
    { path: "/refused", status: 200, type: /^text\/html/, expected: /Sign in with Slack/,
      headers: { host: config.host, accept: "text/html" } },
    { path: "/refused", status: 403, type: /^text\/html/, expected: /<button>Sign out<\/button>/,
      headers: { host: config.host, cookie: nonmemberCookie } },
    { path: "/refused", status: 302, location: "/", headers: { host: config.host, cookie: memberCookie } },
    { path: "/auth/logout", status: 405, headers: { host: config.host, cookie: memberCookie } },
    { path: "/auth/logout", method: "POST", status: 403, cookies: [],
      headers: { host: config.host, cookie: memberCookie, origin: "https://other.example" } },
    { path: "/auth/logout", method: "POST", status: 400, requestBody: "body", cookies: [],
      headers: { host: config.host, cookie: memberCookie, origin: authOrigin, "transfer-encoding": "chunked" } },
    { path: "/auth/logout", method: "POST", status: 400, requestBody: "body", cookies: [],
      headers: { host: config.host, cookie: memberCookie, origin: authOrigin, "content-length": "4" } },
    { path: "/auth/logout", method: "POST", status: 401, cookies: [],
      headers: { host: config.host, cookie: `${memberCookie}; ${memberCookie}`, origin: authOrigin } },
    { path: "/auth/logout", method: "POST", status: 303, location: "/", cookies: [signer.clear(SESSION_COOKIE)],
      headers: { host: config.host, cookie: memberCookie, origin: authOrigin } },
  ];
  for (const { path, status, type, expected, location, raw, frameworkRedirect, cache, headers: requestHeaders,
    method, requestBody, cookies, allow } of routes) {
    const authPath = path.startsWith("/auth/") || path === "/refused";
    const memberPage = ["/", "/missing-page", "/stream-error", "/server-error", "/500", "/_global-error"].includes(path);
    const fields = memberPage ? { cookie: memberCookie, ...requestHeaders } : requestHeaders;
    let response = await requestRaw(path, fields, method, requestBody);
    const locationHeader = response.headers.get("location");
    if (requestHeaders?.RSC === "1" && locationHeader) response = await requestRaw(locationHeader, fields);
    if (!authPath && (raw || frameworkRedirect)) context.diagnostic(`${JSON.stringify(path)} ${response.status} Location=${JSON.stringify(locationHeader)}`);
    const body = await response.text();
    assert.equal(response.status, status, `${method ?? "GET"} ${path}${requestHeaders?.["transfer-encoding"] ? " (chunked)" : ""}`);
    if (!frameworkRedirect) {
      const expectedHeaders = path.startsWith("/auth/callback") ? { ...headers, "referrer-policy": "no-referrer" } : headers;
      for (const [header, value] of Object.entries(expectedHeaders)) assert.equal(response.headers.get(header), value, `${path}: ${header}`);
      const expectedCache = cache ?? (status === 404 ? "private, no-cache, no-store, max-age=0, must-revalidate" : "private, no-store");
      assert.equal(response.headers.get("cache-control"), expectedCache, `${path}: Cache-Control`);
    }
    if (authPath) assert.equal(response.headers.get("x-robots-tag"), "noindex", path);
    if (location !== undefined) assert.equal(response.headers.get("location"), location, path);
    if (allow) assert.equal(response.headers.get("allow"), allow, path);
    if (cookies) assert.deepEqual(response.headers.getSetCookie(), cookies, path);
    if (path === callback && status === 302 && cookies) {
      const session = response.headers.getSetCookie()[1].split(";")[0];
      assert.equal((await legacy({ url: "/", method: "GET", headers: { host: config.host, cookie: session } })).status, 200);
      assert.equal((await requestRaw("/", { cookie: cookies[1].split(";")[0] })).status, 200);
    }
    if (requestBody) assert.equal(response.headers.get("connection"), "close", path);
    if (path === "/auth/start" && status === 302) {
      const authorize = new URL(response.headers.get("location") ?? "");
      assert.equal(authorize.origin + authorize.pathname, "https://slack.com/openid/connect/authorize");
      assert.equal(authorize.searchParams.get("redirect_uri"), slack.redirectUri);
      assert.match(response.headers.getSetCookie().join(), /^__Host-monyo-state=[\w.-]+; Max-Age=600;/);
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (type) assert.match(contentType, type, path);
    if (contentType.startsWith("text/html")) checkHtml(path, parse(body));
    if (typeof expected === "string") assert.equal(body, expected, path);
    if (expected instanceof RegExp) assert.ok(expected.test(body), `${path}: expected ${expected}`);
  }
  context.diagnostic("Callback 302 and 403 each served two Set-Cookie fields byte-equal to the legacy handler");
  const probe = "/probe/balance";
  assert.equal((await requestRaw(probe, { cookie: memberCookie })).status, 404);
  const statePath = join(home, "state.json");
  assert.doesNotMatch(await (await requestRaw("/", { cookie: memberCookie })).text(), /data-theme="valentines"/);
  writeFileSync(statePath, JSON.stringify({ ...emptyState(), themeOverride: "valentines" }));
  assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /data-theme="valentines"/);
  writeFileSync(statePath, "{");
  for (const attempt of [1, 2]) assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /data-theme="valentines"/, String(attempt));
  assert.equal(stderr.match(/state\.json reload failed/g)?.length, 1);
  context.diagnostic("warm state.json override appeared on the next request and survived two malformed reads with one log");
  const oddTarget = await requestRaw("http://authority.example/log-probe?log-query#log-fragment");
  const authRequest = (path: string, method?: string) => requestRaw(path, quotaHeaders, method);
  for (const method of ["HEAD", "PUT"]) {
    for (let count = 0; count < 40; count++) {
      const response = await authRequest("/auth/start", method);
      assert.equal(response.status, 405, `${method} /auth/start request ${count + 1}`);
      assert.deepEqual(response.headers.getSetCookie(), []);
      assert.equal((await legacy({ url: "/auth/start", method, headers: quotaHeaders })).status, 405);
    }
  }
  assert.equal((await legacy({ url: "/auth/start", method: "GET", headers: quotaHeaders })).status, 302);
  for (let count = 0; count < 30; count++) assert.equal((await authRequest("/auth/start")).status, 302);
  assert.equal((await authRequest("/auth/callback")).status, 429);
  const privateStrings = /Markets are coming soon|Loading markets|Stream error fixture/;
  for (const path of ["/", "/me", "/leaderboard", "/results", "/markets", "/markets/unknown", "/markets/unknown/", "/players/U123",
    "/probe/balance", "/announcement/dismiss", "/auth/logout", "/refused", "/stream-error", "/server-error", "/missing-page"]) {
    for (const cookie of ["", nonmemberCookie]) {
      const fields = { host: config.host, cookie, "sec-fetch-mode": "cors", accept: "text/html" };
      const { status } = await legacy({ url: path, method: "GET", headers: fields });
      const response = await requestRaw(path, fields);
      assert.equal(response.status, status, path);
      assert.deepEqual(response.headers.getSetCookie(), [], path);
      assert.doesNotMatch(await response.text(), privateStrings, path);
      context.diagnostic(`Sweep ${path} ${cookie ? "non-member" : "signed-out"} ${status}`);
    }
  }
  for (const cookie of [memberCookie + "x", stateCookie.replace(STATE_COOKIE, SESSION_COOKIE),
    ...[-43_200_000, 1_000].map(offset => signedCookies(authSecret, () => authTime + offset)
      .sign(SESSION_COOKIE, { userId: "U123" }, 43_200).split(";")[0])]) {
    assert.equal((await requestRaw("/", { cookie })).status, 401);
  }
  assert.equal((await requestRaw("/", { host: "other.example", cookie: memberCookie })).status, 400);
  assert.equal((await requestRaw("/healthz", { host: "other.example" })).status, 200);
  for (const [channel, time] of [["C456", authTime], ["C123", authTime - 180_001], ["C123", authTime + 1]] as const) {
    writeDirectory(channel, time);
    assert.equal((await requestRaw("/", { cookie: memberCookie })).status, 503);
  }
  rmSync(join(home, "directory.json"));
  assert.equal((await requestRaw("/markets/unknown/", { cookie: memberCookie })).status, 503);
  const from = (ip: string) => requestRaw("/auth/start", { "cf-connecting-ip": ip });
  for (let count = 0; count < 30; count++) assert.equal((await from("2001:db8:abcd::1")).status, 302);
  assert.equal((await from("2001:0DB8:ABCD:0000:ffff::2")).status, 429);
  for (const ip of ["2001:db8:abcd:1::1", "192.0.2.16"]) assert.equal((await from(ip)).status, 302);
  assert.match(stdout, new RegExp(`^GET /log-probe ${oddTarget.status}$`, "m"));
  assert.doesNotMatch(stdout + stderr, /private-query-marker|code=member|state=fixture-state|authority\.example|log-query|log-fragment/);
  await disabled.stop();
  writeDirectory();

  const actionSecret = "fixture action secret".repeat(2);
  const key = hkdfSync("sha256", actionSecret, "", "monyo action channel v1", 32);
  let calls = 0;
  const revision = 3;
  const balance = 14 * revision;
  const bot = httpServer(async (request, response) => {
    const body = await text(request);
    const signature = createHmac("sha256", Buffer.from(key)).update("v1\nPOST\n/action\n").update(body).digest("hex");
    const action = JSON.parse(body);
    assert.ok(request.headers["x-action-signature"] === signature, "fixture action signature");
    assert.deepEqual([request.method, request.url, action.kind, action.actorId], ["POST", "/action", "balance", "U123"]);
    if (++calls === 2) return response.writeHead(429, { "Retry-After": "17" }).end('{"kind":"refused","text":"Try again shortly."}');
    response.end(JSON.stringify({ kind: "ok", revision, player: { balance } }));
  }).listen(0, host);
  context.after(() => { bot.close(); });
  await once(bot, "listening");
  const actionPort = (bot.address() as typeof address).port;
  const actionEnv = { ACTION_PORT: String(actionPort), ACTION_HOST: host, ACTION_SECRET: actionSecret };
  const enabled = await startServer(actionEnv);
  assert.doesNotMatch(await (await requestRaw("/", { cookie: memberCookie })).text(), /Markets are coming soon/);
  writeFileSync(statePath, JSON.stringify(emptyState()));
  const legacyProbe = createSiteHandler(siteConfig({ ...authEnv, ...actionEnv }), { now: () => authTime, log: () => {} });
  const legacyForm = await legacyProbe({ method: "GET", url: probe, headers: { host: config.host, cookie: memberCookie } });
  const form = await requestRaw(probe, { cookie: memberCookie });
  const html = await form.text();
  assert.ok(form.status === legacyForm.status && html === legacyForm.body, "probe GET matches legacy document");
  const csrf = /name="csrf" value="([\da-f]{64})"/.exec(html)?.[1];
  assert.ok(csrf && html.includes('<!doctype html>') && html.includes(`<form method="post" action="${probe}">`));
  for (const [name, value] of Object.entries(legacySiteHeaders)) assert.equal(form.headers.get(name), value, name);
  const body = `csrf=${csrf}`;
  const formHeaders = { cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded" };
  const targetStatuses: number[][] = [];
  for (const [method, target, requestHeaders, requestBody] of [
    ["GET", "http://authority.example" + probe, { cookie: memberCookie }, undefined],
    ["GET", probe + "?check=yes#fragment", { cookie: memberCookie }, undefined],
    ["POST", probe + "?check=yes#fragment", formHeaders, body],
    ["GET", "/api" + probe, undefined, undefined],
  ] as const) {
    const legacyResponse = await legacyProbe({ method, url: target, headers: { host: config.host, ...requestHeaders } });
    const nextResponse = await requestRaw(target, requestHeaders, method, requestBody);
    assert.equal(legacyResponse.headers.Connection, undefined);
    context.diagnostic(`${method} ${target}: legacy ${legacyResponse.status}, Next ${nextResponse.status}, bot calls ${calls}`);
    targetStatuses.push([legacyResponse.status, nextResponse.status]);
  }
  assert.deepEqual([targetStatuses, calls], [[[400, 400], [400, 400], [400, 400], [401, 401]], 0]);
  const post = (value = body, headers = {}) => requestRaw(probe, { ...formHeaders, ...headers }, "POST", value);
  const { origin: _origin, ...withoutOrigin } = formHeaders;
  assert.equal((await requestRaw(probe, withoutOrigin, "POST", body)).status, 403);
  assert.equal((await requestRaw(probe + "?x=%FF", { cookie: memberCookie })).status, 400);
  assert.equal((await requestRaw("/api" + probe, { cookie: memberCookie })).status, 404);
  for (const [expected, value, overrides, close] of [
    [403, body, { origin: "" }, true], [403, body, { origin: "https://wrong.example" }, true],
    [403, body, { "sec-fetch-site": "same-site" }, true], [415, body, { "content-type": "text/plain", "content-length": "4096" }, true],
    [413, body, { "content-length": "4096" }, true], [400, "csrf=%FF", {}, true], [400, `${body}&${body}`, {}, true],
    [403, "csrf=bad", {}, false], [400, `${body}&actorId=U456`, {}, false],
    [401, body, { cookie: "" }, false], [403, body, { cookie: nonmemberCookie }, false],
  ] as const) {
    const response = await post(value, overrides);
    assert.equal(response.status, expected, `form vector ${expected}`);
    if (close) assert.equal(response.headers.get("connection"), "close");
  }
  const peakRss = () => process.platform === "linux"
    ? Number(/^VmHWM:\s+(\d+)/m.exec(readFileSync(`/proc/${enabled.pid}/status`, "utf8"))?.[1]) : undefined;
  const before = peakRss();
  const large = await post("x".repeat(32 * 1024 * 1024), { "transfer-encoding": "chunked" });
  assert.equal(large.status, 413);
  const after = peakRss();
  if (before !== undefined && after !== undefined) assert.ok(after - before < 16 * 1024, `VmHWM grew from ${before} to ${after} KiB`);
  context.diagnostic(`32 MiB chunked POST returned 413; standalone Linux VmHWM ${before} -> ${after} KiB`);
  for (const [partial, expected] of [[body, 408], ["x".repeat(2049), 413]] as const) {
    const start = performance.now();
    const response = await requestRaw(probe, { ...formHeaders, "transfer-encoding": "chunked" }, "POST", partial, false);
    assert.deepEqual([response.status, response.headers.get("connection")], [expected, "close"]);
    context.diagnostic(`Open upload returned ${response.status} after ${Math.round(performance.now() - start)} ms`);
  }
  assert.equal(calls, 0);
  for (const method of ["HEAD", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "PROPFIND"]) {
    const response = await requestRaw(probe, { cookie: memberCookie }, method);
    assert.deepEqual([response.status, response.headers.get("allow")], [405, "GET, POST"], method);
  }
  const sent = await post(body, { "sec-fetch-site": "same-origin" });
  assert.equal(sent.status, 303);
  assert.ok(/^__Host-monyo_probe=[^;]+; Max-Age=15; Path=\/; Secure; HttpOnly; SameSite=Lax$/.test(
    sent.headers.getSetCookie().join(),
  ), "signed flash cookie attributes");
  const location = new URL(sent.headers.get("location") ?? "");
  assert.equal(location.href, authOrigin + probe);
  const withFlash = { cookie: `${memberCookie}; ${sent.headers.getSetCookie()[0].split(";")[0]}` };
  const background = await requestRaw(location.pathname, { ...withFlash, "sec-purpose": "prefetch" });
  assert.deepEqual(background.headers.getSetCookie(), []);
  assert.doesNotMatch(await background.text(), /Balance:/);
  const receipt = await requestRaw(location.pathname, { ...withFlash, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" });
  assert.match(await receipt.text(), new RegExp(`Balance: ${balance}`));
  assert.deepEqual(receipt.headers.getSetCookie(), [signer.clear(PROBE_COOKIE)]);
  assert.doesNotMatch(await (await requestRaw(location.pathname, { cookie: memberCookie })).text(), /Balance:/);
  context.diagnostic(`HTTP form POST followed its 303 as a document GET; fixture revision ${revision} yielded Balance: ${balance} once`);
  const botLimited = await post();
  assert.deepEqual([botLimited.status, botLimited.headers.get("retry-after")], [429, "17"]);
  for (let attempt = 2; attempt < 8; attempt++) assert.equal((await post()).status, 303);
  const limited = await post();
  assert.deepEqual([limited.status, limited.headers.get("retry-after")], [429, "60"]);
  assert.equal(calls, 8);
});
