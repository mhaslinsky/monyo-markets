import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, hkdfSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer, METHODS, request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { parse } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { buyFee, buyFill, DEFAULT_BUY_FEE_BASIS_POINTS, DEFAULT_MARKET_LIQUIDITY, emptyState, MARKET_ART_IDS, parseState, TRADE_LIMIT } from "@monyo-markets/contract";
import type { EventRecord, Market, TradeRecord } from "@monyo-markets/contract";
import { pickMarketArt } from "@monyo-markets/contract/card-art";
import { SITE_SCRIPT } from "@monyo-markets/contract/site-countdown";
import { actionCsrf, faq, legacySiteHeaders, parseCookies, patchNotes, PROBE_COOKIE, SESSION_COOKIE, siteConfig, signedCookies, STATE_COOKIE, tradeForms } from "@monyo-markets/site-server";
import { openEngine } from "../../apps/bot/src/engine/index.ts";
import { startActionListener } from "../../apps/bot/src/actions/index.ts";
import { openOfflineSlackMarket, slackConfig } from "../../apps/bot/src/slack/slack.ts";
import { bonyoBuyQuips, pickBonyoBuyQuip } from "../../apps/site/app/(site)/markets/[id]/bonyo-buy-quips.ts";
import { checkLeaderboard } from "../fixtures/next-leaderboard.ts";
import { authNonce, authOrigin, authSecret, authTime, slack } from "../fixtures/slack-auth.ts";

const root = join(import.meta.dirname, "../..");
const site = join(root, "apps/site");
const host = "127.0.0.1";
const timeout = 120_000;
const headers = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000",
  "referrer-policy": "same-origin",
};

function checkHtml(path: string, node: DefaultTreeAdapterTypes.Node) {
  if ("tagName" in node) {
    assert.notEqual(node.tagName, "style", `${path}: inline <style>`);
    if (node.tagName === "script") {
      const src = node.attrs.find(attr => attr.name === "src")?.value;
      assert.ok(src, `${path}: inline <script>`);
      assert.equal(new URL(src, authOrigin).origin, authOrigin, `${path}: cross-origin <script>`);
    }
    for (const attr of node.attrs) assert.doesNotMatch(attr.name, /^(style$|on)/i, `${path}: inline ${attr.name} on <${node.tagName}>`);
  }
  if ("content" in node) checkHtml(path, node.content);
  if ("childNodes" in node) for (const child of node.childNodes) checkHtml(path, child);
}

function countImages(node: DefaultTreeAdapterTypes.Node, src: string): number {
  if ("tagName" in node && node.tagName === "img" && node.attrs.some(attr => attr.name === "src" && attr.value === src)) return 1;
  if ("content" in node) return countImages(node.content, src);
  if ("childNodes" in node) return node.childNodes.reduce((count, child) => count + countImages(child, src), 0);
  return 0;
}

function checkPopovers(markup: string, expected: readonly string[]) {
  const buttons = new Map<string, string>();
  const panels: string[] = [];
  const visit = (node: DefaultTreeAdapterTypes.Node) => {
    if ("tagName" in node) {
      const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
      const target = attrs.get("popovertarget");
      if (node.tagName === "button" && target && target !== "events-directory") {
        assert.ok(!buttons.has(target), `Duplicate popover target ${target}`);
        buttons.set(target, attrs.get("aria-label") ?? "");
      }
      if (attrs.has("popover") && attrs.get("id") !== "events-directory") panels.push(attrs.get("id") ?? "");
    }
    if ("childNodes" in node) node.childNodes.forEach(visit);
  };
  visit(parse(markup));
  assert.deepEqual([...buttons.keys()].sort(), panels.sort());
  for (const label of expected) assert.ok([...buttons.values()].includes(`About ${label}`), label);
}

function checkRequestClose(route: "market" | "results" | "profile") {
  const probe = spawnSync(process.execPath, ["--test", "--test-reporter=tap", join(root, "test/fixtures/market-request-close.mts")], {
    encoding: "utf8", timeout, env: { ...process.env, NODE_TEST_CONTEXT: undefined, MONYO_TEST_CLOSE_ROUTE: route },
  });
  assert.equal(probe.status, 0, probe.error?.message ?? probe.stdout + probe.stderr);
  assert.ok(probe.stdout.includes(`ok 1 - a ${route} proxy resumed after response close`), probe.stdout + probe.stderr);
}

test("market proxy skips a snapshot when the response closes before the proxy runs", () => {
  checkRequestClose("market");
});

test("results proxy clears its snapshot on disconnect and cannot reattach it", () => {
  checkRequestClose("results");
});

test("profile snapshot clears on disconnect and cannot be restored", () => {
  checkRequestClose("profile");
});

const layoutSegment = "/!" + Buffer.from("(site)").toString("base64url");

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
  const statePath = join(home, "state.json");
  writeFileSync(statePath, JSON.stringify(emptyState()));
  const writeDirectory = (channel = "C123", updatedAt = authTime, memberIds = ["U123"]) => writeFileSync(join(home, "directory.json"), JSON.stringify({
    version: 1, updatedAt: new Date(updatedAt).toISOString(), channel, memberIds,
  }));
  writeDirectory();
  const config = siteConfig(authEnv);
  const signer = signedCookies(authSecret, () => authTime);
  const memberSession = signer.sign(SESSION_COOKIE, { userId: "U123" }, 43_200);
  const stateCookie = signer.sign(STATE_COOKIE, { state: "fixture-state", nonce: authNonce }, 600).split(";")[0];
  const memberCookie = memberSession.split(";")[0];
  const nonmemberCookie = signer.sign(SESSION_COOKIE, { userId: "U456" }, 43_200).split(";")[0];
  const callback = "/auth/callback?code=member&state=fixture-state";
  const denied = callback.replace("=member", "=nonmember");
  const callbackHeaders = { host: config.host, cookie: stateCookie };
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
      if (line.includes("Ready in")) { server.stdout.resume(); return { stop, pid: server.pid, output: server.stdout }; }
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


  await context.test("the install manifest and icons are public", async () => {
    const response = await requestRaw("/manifest.webmanifest");
    assert.equal(response.status, 200);
    const manifest = await response.json();
    assert.deepEqual([manifest.name, manifest.short_name, manifest.start_url, manifest.scope, manifest.display,
      manifest.theme_color, manifest.background_color], ["Monyo Markets", "Monyo", "/", "/", "standalone", "#eef1f7", "#eef1f7"]);
    assert.ok(manifest.icons.some((icon: { sizes: string }) => icon.sizes === "192x192"));
    assert.ok(manifest.icons.some((icon: { sizes: string }) => icon.sizes === "512x512"));
    assert.ok(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable"));
    for (const icon of [...manifest.icons.map((icon: { src: string }) => icon.src), "/pwa/apple-touch-icon.png"]) {
      const image = await requestRaw(icon);
      assert.equal(image.status, 200, icon);
      assert.equal(image.headers.get("content-type"), "image/png", icon);
    }
    const signIn = await (await requestRaw("/", { accept: "text/html" })).text();
    assert.match(signIn, /rel="manifest" href="\/manifest\.webmanifest"/);
    assert.match(signIn, /src="\/pwa-register\.js"/);
    const [, colorModeSrc] = signIn.match(/<head>[^]*<script src="(\/color-mode\.js\?v=[0-9a-f]{12})"><\/script>[^]*<\/head>/) ?? [];
    assert.ok(colorModeSrc, "sign-in loads the color mode script in <head>");
    const colorMode = await requestRaw(colorModeSrc);
    assert.deepEqual([colorMode.status, colorMode.headers.get("content-type"), colorMode.headers.get("cache-control")],
      [200, "text/javascript; charset=utf-8", "public, max-age=31536000, immutable"]);
  });

  let network: typeof fetch;
  let findOffline: () => Promise<Response | undefined>;
  const handlers = new Map<string, (event: object) => void>();
  const navigation = { method: "GET", mode: "navigate", url: authOrigin + "/me" };
  async function dispatchFetch(request = navigation, preloadResponse?: Promise<Response>) {
    let result: Promise<Response> | undefined;
    handlers.get("fetch")?.({ request, preloadResponse, respondWith: (response: Promise<Response>) => { result = response; } });
    return result;
  }

  await context.test("the worker uses the network for a successful private navigation and ignores other requests", async () => {
    const worker = await requestRaw("/sw.js");
    assert.equal(worker.status, 200);
    runInNewContext(await worker.text(), {
      self: { location: { origin: authOrigin }, registration: { navigationPreload: {} },
        addEventListener: handlers.set.bind(handlers) },
      fetch: (request: Request) => network(request),
      caches: { open: () => ({ match: () => findOffline() }) },
      URL, Response, Request,
    });
    const live = new Response("member response");
    network = async request => { assert.equal(request, navigation); return live; };
    findOffline = async () => assert.fail("successful navigation must bypass Cache Storage");
    assert.equal(await dispatchFetch(), live);
    const preloaded = new Response("preloaded member response");
    network = async () => assert.fail("preloaded navigation must bypass the worker fetch");
    assert.equal(await dispatchFetch(navigation, Promise.resolve(preloaded)), preloaded);
    for (const path of ["/auth/start", "/auth/callback"]) {
      assert.equal(await dispatchFetch({ ...navigation, url: authOrigin + path }), undefined, path);
    }
    assert.equal(await dispatchFetch({ ...navigation, mode: "cors", url: authOrigin + "/probe/balance" }), undefined);
    assert.equal(await dispatchFetch({ ...navigation, method: "POST" }), undefined);
  });

  await context.test("the worker install sends same-origin cookies so an access gate lets the offline page through", async () => {
    let installRequest: Request | undefined;
    network = async request => { installRequest = request as Request; throw new Error("network stopped"); };
    let install: Promise<unknown> | undefined;
    handlers.get("install")?.({ waitUntil: (task: Promise<unknown>) => { install = task; } });
    await assert.rejects(install ?? Promise.resolve(), /network stopped/);
    assert.equal(installRequest?.credentials, "same-origin");
  });

  await context.test("the worker serves the public offline page on navigation failure", async () => {
    network = async () => { throw new TypeError("Network unavailable"); };
    const offline = await requestRaw("/offline.html");
    assert.equal(offline.status, 200);
    findOffline = async () => offline;
    const fallback = await dispatchFetch(navigation, Promise.reject(new TypeError("Preload unavailable")));
    assert.equal(fallback, offline);
    assert.match(await fallback?.text() ?? "", /You're offline/);
  });

  await context.test("OAuth preload is ignored without cookies, redirects or throttle use", async () => {
    const preload = { "service-worker-navigation-preload": "true", "cf-connecting-ip": "192.0.2.89" };
    for (const path of ["/auth/start", callback]) {
      for (let attempt = 0; attempt < 31; attempt++) {
        const response = await requestRaw(path, { ...callbackHeaders, ...preload });
        assert.equal(response.status, 204, path.split("?")[0]);
        assert.deepEqual(response.headers.getSetCookie(), []);
        assert.equal(response.headers.get("location"), null);
      }
    }
    assert.equal((await requestRaw("/auth/start", { "cf-connecting-ip": "192.0.2.89" })).status, 302);
  });

  await context.test("site prerenders keep private chrome out of HTML and flight", () => {
    for (const [route, loading] of [
      ["index", "markets"], ["results", "results"], ["leaderboard", "standings"],
      ["me", "profile"], ["players/[id]", "profile"], ["markets/[id]", "market"], ["faq", null],
    ] as const) {
      const artifact = join(site, ".next/server/app", route);
      const shell = readFileSync(artifact + ".html", "utf8");
      assert.match(shell, /Loading balance/, route);
      assert.doesNotMatch(shell, new RegExp(`Loading ${loading}`), route);
      const pageKey = route === "index" ? "" : "/" + route.replace("[id]", "$d$id");
      const segment = (key: string) => readFileSync(`${artifact}.segments${key}.segment.rsc`, "utf8");
      const privateFields = /data-theme|viewerId|wallet-n|repeatCount|avatar|153,579|246,802/i;
      for (const payload of [shell, segment("/_tree"), segment("/_full"), segment(layoutSegment)]) {
        assert.doesNotMatch(payload, privateFields, route);
        if (route !== "faq") assert.doesNotMatch(payload, /aria-current/, route);
      }
      assert.doesNotMatch(segment(layoutSegment), /aria-current/, route);
      const page = segment(layoutSegment + pageKey + "/__PAGE__");
      if (loading) assert.match(page, new RegExp(`Loading ${loading}`), route);
      else assert.match(page, /One trade, start to finish/, route);
      assert.doesNotMatch(page, privateFields, route);
    }
  });

  rmSync(statePath);
  const coldProfile = await requestRaw("/me", { cookie: memberCookie });
  assert.equal(coldProfile.status, 500);
  const coldBody = await coldProfile.text();
  checkHtml("/me cold snapshot", parse(coldBody));
  assert.doesNotMatch(coldBody, /Loading profile/);
  assert.match(coldBody, /<form class="sign-out" method="post" action="\/auth\/logout">/);
  writeFileSync(statePath, JSON.stringify(emptyState()));

  await checkLeaderboard({
    context, home, statePath, site, requestRaw, memberCookie, nonmemberCookie, signer,
    checkHtml: (body, response) => {
      for (const [name, value] of Object.entries(headers)) assert.equal(response.headers.get(name), value);
      checkHtml("/leaderboard", parse(body));
    },
    restoreDirectory: writeDirectory,
  });

  await context.test("admin console and market writes enforce membership and the admin role", async adminCase => {
    adminCase.after(() => { writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    writeDirectory("C123", authTime, ["U123", "U456", "UMOD"]);
    const auditLog = ["Earlier correction", "Latest correction"].map((reason, index) => ({
      adminId: "U123", subject: "U456", action: "editMarket", source: "site", requestId: `audit-${index}`, reason,
      at: new Date(authTime + index * 1000).toISOString(), changes: [{ field: ["question"], before: "Old", after: "New" }],
    }));
    const economy = [
      { at: new Date(authTime).toISOString(), kind: "signup", amount: 1000, userId: "U456" },
      { at: new Date(authTime).toISOString(), kind: "admin", amount: -120, userId: "U456" },
    ];
    const players = { U456: { balance: 880, allowancePeriodStart: authTime, bankruptcyCount: 0, bankruptcyMonth: null } };
    writeFileSync(statePath, JSON.stringify({ ...emptyState(), admins: ["U123"], moderators: ["UMOD"], auditLog, economy, players }));
    const moderatorCookie = signer.sign(SESSION_COOKIE, { userId: "UMOD" }, 43_200).split(";")[0];
    const unsigned = await requestRaw("/admin", { accept: "text/html" });
    assert.match(await unsigned.text(), /Sign in with Slack/);
    assert.equal((await requestRaw("/admin", { cookie: nonmemberCookie })).status, 404);
    assert.doesNotMatch(await (await requestRaw("/", { cookie: nonmemberCookie })).text(), /href="\/admin"/);
    const moderator = await requestRaw("/admin?tab=players", { cookie: moderatorCookie });
    assert.equal(moderator.status, 200);
    const moderatorBody = await moderator.text();
    assert.match(moderatorBody, /Moderator console/);
    assert.match(moderatorBody, /href="\/admin"/);
    assert.match(moderatorBody, /id="markets"/);
    assert.doesNotMatch(moderatorBody, /href="\/admin\?tab=players"|id="players"/);
    const moderatorAudit = await (await requestRaw("/admin?tab=audit", { cookie: moderatorCookie })).text();
    assert.doesNotMatch(moderatorAudit, /Earlier correction/);
    const admin = await requestRaw("/admin?tab=players&q=U456", { cookie: memberCookie });
    assert.equal(admin.status, 200);
    const body = await admin.text();
    assert.match(body, /Admin console/);
    assert.match(body, /href="\/admin"/);
    assert.match(body, /<a [^>]*href="\/admin\/players\/U456">Unknown player<\/a>/, "player search row opens the admin player page");
    for (const [path, cookie, section] of [
      ["/admin?q=U456", memberCookie, "players"], ["/admin?q=U456", moderatorCookie, "markets"],
      ["/admin?tab=unknown&q=U456", memberCookie, "markets"],
    ]) {
      assert.match(await (await requestRaw(path, { cookie })).text(), new RegExp(`<section id="${section}"`));
    }
    const sections = ["markets", "players", "audit", "economy"];
    for (const [tab, expected] of [["unknown", "markets"], ...sections.map(section => [section, section])]) {
      const markup = await (await requestRaw(`/admin?tab=${tab}`, { cookie: memberCookie })).text();
      assert.deepEqual(sections.filter(section => markup.includes(`id="${section}"`)), [expected]);
      assert.match(markup, /Needs attention/);
    }
    const auditBody = await (await requestRaw("/admin?tab=audit", { cookie: memberCookie })).text();
    assert.match(auditBody, /Latest correction[\s\S]*Earlier correction/);
    const economyBody = await (await requestRaw("/admin?tab=economy", { cookie: memberCookie })).text();
    const economySection = economyBody.match(/<section id="economy"[\s\S]*?<\/section>/)?.[0] ?? "";
    assert.match(economySection, /Economy[\s\S]*Credits in balances[\s\S]*880[\s\S]*<table/);
    assert.match(economySection, /2026-11-30[\s\S]*Total[\s\S]*880[\s\S]*signup[\s\S]*1,000[\s\S]*admin[\s\S]*-120/);
    assert.equal(economySection.match(/<time /g)?.length, 1, "weeks before the first recorded change are hidden");
    for (const kind of ["editMarket", "reopenMarket"]) {
      const payload = new URLSearchParams({ kind, reason: "Correction" }).toString();
      const response = await requestRaw("/markets/00000000-0000-4000-8000-000000000001/manage",
        { "content-type": "application/x-www-form-urlencoded", "content-length": String(payload.length), origin: authOrigin },
        "POST", payload);
      assert.equal(response.status, 401);
    }
  });

  await context.test("browser icons are public", async () => {
    const paths = ["/favicon.ico", "/icon.svg"];
    const icons = await Promise.all(paths.map(path => requestRaw(path)));
    assert.deepEqual(icons.map(icon => icon.status), [200, 200]);
    for (const icon of icons) assert.match(icon.headers.get("content-type") ?? "", /^image\//);
  });

  const quotaHeaders = { host: config.host, "cf-connecting-ip": "192.0.2.15" };
  await context.test("signed-out market navigation carries its return path into OAuth state", async proof => {
    const response = await requestRaw("/markets/abc", { accept: "text/html" });
    const link = '<a href="/auth/start?next=%2Fmarkets%2Fabc">Sign in with Slack</a>';
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(link), link);
    const start = await requestRaw("/auth/start?next=%2Fmarkets%2Fabc");
    assert.equal(start.status, 302);
    const authorize = new URL(start.headers.get("location") ?? "");
    assert.equal(authorize.origin + authorize.pathname, "https://slack.com/openid/connect/authorize");
    const state = start.headers.getSetCookie()[0]?.split(";")[0];
    assert.ok(signer.verify(STATE_COOKIE, parseCookies(state).get(STATE_COOKIE), 600)?.next === "/markets/abc");
    authorize.searchParams.set("state", "[redacted]");
    authorize.searchParams.set("nonce", "[redacted]");
    proof.diagnostic(`${link}\nLocation: ${authorize.href}`);
  });
  assert.equal((await requestRaw("/", { cookie: `junk; ${memberCookie}; other=one; other=bad value` })).status, 200, "ignore unrelated cookies");
  assert.equal((await requestRaw("/", { cookie: `${memberCookie}; ${memberCookie}` })).status, 401, "reject duplicate session cookies");
  const routes: {
    path: string; status: number; type?: RegExp; expected?: string | RegExp;
    location?: string | null; cache?: string; raw?: boolean; frameworkRedirect?: boolean; headers?: Record<string, string>;
    method?: string; requestBody?: string; cookies?: string[]; allow?: string;
  }[] = [
    { path: "/", status: 200, type: /^text\/html/, expected: /<link rel="stylesheet" href="\/_next\/static\/[^"]+\.css"[^>]*>[\s\S]*<p class="board-empty [^"]*">Loading markets…<\/p>[\s\S]*<p class="board-empty [^"]*">No markets<\/p>[\s\S]*<template data-rci/ },
    { path: "/?private-query-marker=secret", status: 200, type: /^text\/html/, expected: /<a href="\/auth\/start">Sign in with Slack<\/a>/, cookies: [], headers: { ...quotaHeaders, accept: "text/html" } },
    { path: "/plain.css", status: 200, type: /^text\/css/, expected: readFileSync(join(site, "public/plain.css"), "utf8") },
    { path: "/site.js", status: 200, type: /^text\/javascript; charset=utf-8$/, expected: SITE_SCRIPT },
    { path: "/missing-page", status: 404, type: /^text\/html/, expected: /<h1>Page not found<\/h1>/ },
    { path: "/healthz", status: 200, type: /^text\/plain/, expected: "ok" },
    { path: "/robots.txt", status: 200, type: /^text\/plain/, expected: "User-agent: *\nDisallow: /\n" },
    { path: `/_next/static/chunks/${staticChunk}`, status: 200, cache: "public, max-age=31536000, immutable", headers: { cookie: "" } },
    { path: "/", status: 200, type: /^text\/x-component/, expected: /No markets/, headers: { RSC: "1" } },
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
    { path: callback, status: 302, location: "/", headers: callbackHeaders, cookies: [signer.clear(STATE_COOKIE), memberSession] },
    { path: denied, status: 403, type: /^text\/html/, expected: /You need to be in #monyo-markets/,
      headers: callbackHeaders, cookies: [signer.clear(STATE_COOKIE), signer.clear(SESSION_COOKIE)] },
    { path: callback, status: 400, type: /^text\/html/, expected: /Try again/, cookies: [],
      headers: { host: config.host, cookie: `${stateCookie}; ${stateCookie}` } },
    { path: "/refused", status: 200, type: /^text\/html/, expected: /Sign in with Slack/,
      headers: { host: config.host, accept: "text/html" } },
    { path: "/refused", status: 403, type: /^text\/html/, expected: /<button>Sign out<\/button>/,
      headers: { host: config.host, cookie: nonmemberCookie } },
    { path: "/refused", status: 302, location: "/", headers: { host: config.host, cookie: memberCookie } },
    { path: "/auth/logout", status: 405, headers: { host: config.host, cookie: memberCookie } },
    { path: "/auth/logout", method: "POST", status: 403, cookies: [],
      headers: { host: config.host, cookie: memberCookie } },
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
    if ((authPath || path === "/?private-query-marker=secret") && type?.test("text/html")) {
      assert.match(body, /<link rel="stylesheet" href="\/plain\.css">/, path);
      const withoutRegistration = body.replace('<script async src="/pwa-register.js"></script>', "").replace(/<script src="\/color-mode\.js\?v=[0-9a-f]{12}"><\/script>/, "");
      assert.doesNotMatch(withoutRegistration, /<(?:style|script)\b|\sstyle=/, path);
    }
    if (location !== undefined) assert.equal(response.headers.get("location"), location, path);
    if (allow) assert.equal(response.headers.get("allow"), allow, path);
    if (cookies) assert.deepEqual(response.headers.getSetCookie(), cookies, path);
    if (path === callback && status === 302 && cookies) {
      const session = response.headers.getSetCookie()[1].split(";")[0];
      assert.equal((await requestRaw("/", { cookie: session })).status, 200);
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
    if (path === "/refused" && status === 200) {
      assert.equal(countImages(parse(body), "/bonyo-idle-still.webp"), 0, "the signed-out page has no Bonyo");
    }
    if (typeof expected === "string") assert.equal(body, expected, path);
    if (expected instanceof RegExp) assert.ok(expected.test(body), `${path}: expected ${expected}`);
  }
  const probe = "/probe/balance";
  assert.equal((await requestRaw(probe, { cookie: memberCookie })).status, 404);
  assert.doesNotMatch(await (await requestRaw("/", { cookie: memberCookie })).text(), /data-theme="valentines"|\/auth\/logout/);
  writeFileSync(statePath, JSON.stringify({ ...emptyState(), themeOverride: "valentines" }));
  assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /data-theme="valentines"/);
  const priorReloadWarnings = stderr.match(/state\.json reload failed/g)?.length ?? 0;
  writeFileSync(statePath, "{");
  for (const attempt of [1, 2]) assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /data-theme="valentines"/, String(attempt));
  assert.equal(stderr.match(/state\.json reload failed/g)?.length, priorReloadWarnings + 1);
  context.diagnostic("warm state.json override appeared on the next request and survived two malformed reads with one log");
  await context.test("FAQ renders for members and asks visitors to sign in", async () => {
    const member = await requestRaw("/faq", { cookie: memberCookie });
    assert.equal(member.status, 200);
    const markup = await member.text();
    checkHtml("/faq", parse(markup));
    assert.match(markup, /<h1 class="h1">FAQ<\/h1>/);
    assert.match(markup, /One trade, start to finish/);
    const houseRules = [...markup.matchAll(/<article id="house-rules"[^>]*>(.*?)<\/article>/gs)];
    assert.equal(houseRules.length, 2, "the normal and no-script FAQ each render a House rules card");
    for (const [, card] of houseRules) {
      assert.match(card, /<h2 id="market-odds"[^>]*>House rules<\/h2><ul id="teaming-rule"/);
      assert.equal(card.match(/<li>Teaming up to hand another player credits isn&#x27;t allowed\. Moderators reverse it\.<\/li>/g)?.length, 1);
    }
    assert.ok(markup.includes(faq.credits.title));
    assert.ok(markup.replaceAll("<!-- -->", "").includes(faq.credits.answer.map(span =>
      typeof span === "string" ? span : `<b>${span.bold}</b>`).join("")));
    assert.doesNotMatch(markup, /aria-label="Ask Bonyo"/);
    assert.match(markup, /class="wallet-n [^"]*">1,000</);
    assert.match(markup, /data-theme="valentines"/);
    assert.equal(markup.match(/<a[^>]*aria-current="page"[^>]*href="\/faq"/g)?.length, 2);
    const visitor = await requestRaw("/faq", { accept: "text/html" });
    assert.equal(visitor.status, 200);
    const signIn = await visitor.text();
    assert.match(signIn, /Sign in with Slack/);
    assert.doesNotMatch(signIn, /One trade, start to finish/);
    assert.equal((await requestRaw("/faq")).status, 401);
  });
  await context.test("FAQ and What's New have separate views", async () => {
    const faqMarkup = await (await requestRaw("/faq", { cookie: memberCookie })).text();
    assert.match(faqMarkup, /One trade, start to finish/);
    assert.doesNotMatch(faqMarkup, /aria-labelledby="whats-new"/);
    const path = "/faq/whats-new";
    const response = await requestRaw(path, { cookie: memberCookie });
    assert.equal(response.status, 200);
    const notesMarkup = await response.text();
    assert.match(notesMarkup, /href="\/faq\/whats-new"[^>]*aria-current="page"/);
    assert.match(notesMarkup, /The FAQ page has a What&#x27;s New tab[\s\S]*On desktop, lobby promos fill their space/);
    assert.doesNotMatch(notesMarkup, /One trade, start to finish/);
  });
  await context.test("FAQ worked trade shows the engine fill and payout", async () => {
    const { shares } = buyFill({ YES: 0, NO: 0 }, "YES", 10, DEFAULT_MARKET_LIQUIDITY);
    const response = await requestRaw("/faq", { cookie: memberCookie });
    assert.equal(response.status, 200);
    const markup = (await response.text()).replaceAll("<!-- -->", "");
    assert.match(markup, new RegExp(`You get</small><b[^>]*>${shares}</b>`));
    assert.match(markup, new RegExp(`If YES wins</small><b[^>]*>${shares} credits</b>`));
    assert.match(markup, /If NO wins<\/small><b[^>]*>0 credits<\/b>/);
    if (!DEFAULT_BUY_FEE_BASIS_POINTS) assert.doesNotMatch(markup, /Fee: \d|Total: \d|Results are after fees\./);
  });
  await context.test("term buttons target unique native popovers", async () => {
    for (const [path, terms] of [["/", ["Price / odds"]], ["/me", ["Bankruptcy"]]] as const) {
      const response = await requestRaw(path, { cookie: memberCookie });
      assert.equal(response.status, 200);
      checkPopovers(await response.text(), terms);
    }
  });
  await context.test("results sets status and Allow before streaming", async () => {
    const directoryPath = join(home, "directory.json");
    const checkResults = async (url: string, method: string, cookie: string, status: number, accept = "*/*") => {
      const requestHeaders = { host: config.host, cookie, accept };
      const actual = await requestRaw(url, requestHeaders, method);
      const body = await actual.text();
      assert.deepEqual([actual.status, actual.headers.get("allow"), actual.headers.get("location")],
        [status, status === 405 ? "GET" : null, null], `${method} ${url}`);
      assert.equal(actual.headers.get("cache-control"), "private, no-store");
      if (status === 200) assert.match(body, cookie ? /<h1 class="h1" id="results-heading">Results<\/h1>/ : /Sign in with Slack/);
      else if (status === 403) assert.match(body, /You need to be in #monyo-markets/);
      else if (status === 503) assert.match(body, /check channel membership/);
      else if (status === 404 && url.startsWith("/markets/")) assert.match(body, /Market not found/);
      else assert.equal(body, "");
    };
    for (const method of METHODS.filter(method => method !== "CONNECT")) await checkResults("/results", method, memberCookie, method === "GET" ? 200 : 405);
    await checkResults("/results", "GET", "", 200, "text/html");
    await checkResults("/results", "GET", "", 401);
    await checkResults("/results", "POST", "", 401, "text/html");
    for (const method of ["GET", "POST"]) {
      await checkResults("/results", method, nonmemberCookie, 403);
      for (const url of ["/results?bad=%", "http://authority.example/results", "//results"]) await checkResults(url, method, memberCookie, 400);
      for (const url of ["/results/", "/results//", "/%72esults", "/RESULTS", "/results\\"]) await checkResults(url, method, memberCookie, 404);
      await checkResults("/old/../results", method, memberCookie, method === "GET" ? 200 : 405);
      for (const url of ["/markets/%2e%2e/results",
        "/markets/%2E%2E/results", "/markets/x/%2e%2e/../results", "/markets/../results", "/markets/.%2e/results",
        "/markets/%2e./results", "/markets/a/../../results", "/markets/%2e%2e/results/", "/markets/%ZZ/../results",
        "/markets/%2e%2e/results?x=1"]) {
        await checkResults(url, method, memberCookie, method === "GET" ? 404 : 405);
      }
    }
    rmSync(directoryPath);
    try { await checkResults("/results", "GET", memberCookie, 503); await checkResults("/results", "POST", memberCookie, 503); }
    finally { writeDirectory(); }
    writeFileSync(statePath, JSON.stringify(emptyState()));
    await checkResults("/results", "GET", memberCookie, 200);
    rmSync(statePath);
    try { await checkResults("/results", "GET", memberCookie, 200); }
    finally { writeFileSync(statePath, JSON.stringify(emptyState())); }
  });
  await context.test("populated results show settled cards and isolate HTML, RSC and prefetch", async resultsCase => {
    resultsCase.after(() => { writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    const at = (day: number) => new Date(Date.UTC(2026, 10, day)).toISOString();
    const market = (id: string, overrides: Partial<Market> = {}): Market => ({
      id, creatorId: "U123", question: id, criteria: "Fixture", excludedIds: [], jobDeclaration: "not-about-a-job",
      createdAt: at(1), closeAt: at(10), earlyClosed: false, settlement: { status: "resolved", winner: "YES", settledAt: at(12) },
      liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {}, ...overrides,
    });
    const choice = (id: string, winner: string, outstanding: Record<string, number>, liquidity = 100) =>
      market(id, { kind: "choice", choices: ["Alpha", "Beta", "Gamma"], outstanding, liquidity, settlement: { status: "resolved", winner } });
    const position = (netCredits: number, yes = 0) => ({ netCredits, shares: { YES: yes, NO: 0 } });
    const player = (balance: number) => ({ balance, allowancePeriodStart: authTime, bankruptcyCount: 0, bankruptcyMonth: null });
    const voided = { status: "voided" } as const;
    const titles = ["settled-first", "upset", "favorite", "legacy-new", "binary tie", "choice tie", "rounding tie", "tied leaders", "&lt;script&gt; &amp;", "legacy-old"];
    const entries = [
      market("legacy-old", { settlement: voided, createdAt: at(0) }),
      market("settled-first", { settlement: { ...voided, settledAt: at(14) }, positions: { U123: position(0) } }),
      market("upset", { outstanding: { YES: 42, NO: 80 }, positions: { U123: position(83_761, 30), U789: position(-91_624) } }),
      market("favorite", { outstanding: { YES: 12, NO: 70 }, settlement: { status: "resolved", winner: "NO", settledAt: at(11) } }),
      market("legacy-new", { settlement: voided, createdAt: at(4) }),
      market("binary tie", { settlement: { status: "resolved", winner: "YES" } }),
      choice("choice tie", "Alpha", { Alpha: 0, Beta: 0, Gamma: 0 }),
      choice("rounding tie", "Beta", { Alpha: 0, Beta: 2, Gamma: 2 }, 100_000),
      choice("tied leaders", "Gamma", { Alpha: 101, Beta: 101, Gamma: 1 }),
      market("escaped", { question: "<script> &", settlement: { status: "resolved", winner: "YES" } }),
      market("fixture-results-invalid-market", { question: "Fixture render fault" }),
      market("broken-card", { creatorId: "UFAIL" }),
      market("live ticker question", { settlement: null, closeAt: new Date(authTime + 86_400_000).toISOString() }),
    ];
    writeFileSync(statePath, JSON.stringify({ ...emptyState(), markets: Object.fromEntries(entries.map(entry => [entry.id, entry])),
      players: { U123: player(153_579), U789: player(246_802) }, themeOverride: "auto" }));
    writeFileSync(join(home, "directory.json"), JSON.stringify({ version: 1, channel: "C123", updatedAt: new Date(authTime).toISOString(),
      memberIds: ["U123", "U789"], profiles: { UFAIL: { name: "Fixture render fault" } } }));
    const secondCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    const markers = [/153,579|83,761/, /246,802|91,624/];
    const shell = readFileSync(join(site, ".next/server/app/results.html"), "utf8");
    const pageSegment = readFileSync(join(site, ".next/server/app/results.segments" + layoutSegment + "/results/__PAGE__.segment.rsc"), "utf8");
    assert.match(pageSegment, /Loading results/);
    for (const [mode, fields] of [
      ["HTML", {}], ["RSC", { RSC: "1" }],
      ["tree prefetch", { RSC: "1", "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": "/_tree" }],
      ["page prefetch", { RSC: "1", "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": layoutSegment + "/results/__PAGE__" }],
    ] as const) {
      const replies = await Promise.all([memberCookie, secondCookie, ""].map(async cookie => {
        const requestHeaders = { cookie, accept: "text/html", ...fields };
        let response = await requestRaw("/results", requestHeaders);
        if (response.status === 307) response = await requestRaw(response.headers.get("location") ?? "", requestHeaders);
        return { cookie, response, body: await response.text() };
      }));
      for (const [index, { cookie, response, body }] of replies.entries()) {
        assert.equal(response.status, cookie || mode === "HTML" ? 200 : 401, mode);
        assert.equal(response.headers.get("cache-control"), "private, no-store", mode);
        assert.doesNotMatch(body, markers[index === 0 ? 1 : 0], mode);
        const privateContent = cookie && !mode.endsWith("prefetch");
        if (privateContent) for (const marker of markers[index].source.split("|")) assert.ok(body.includes(marker), mode);
        else assert.doesNotMatch(body, markers[index === 0 ? 0 : 1], mode);
        if (mode.endsWith("prefetch")) assert.doesNotMatch(body, /live ticker question|data-theme|viewerId|repeatCount/);
        if (mode === "page prefetch" && cookie) assert.equal(body, pageSegment);
        if (mode !== "HTML" || !cookie) continue;
        assert.ok(body.startsWith(shell));
        checkHtml("populated results", parse(body));
        const live = body.slice(shell.length);
        assert.match(live, /data-theme="christmas"><div class="theme-fx theme-fx-christmas"[^>]*><span class="snow-layer"><\/span><\/div><header class="/);
        assert.equal(live.match(/class="[^"]*" aria-current="page" href="\/results"/g)?.length, 2);
        assert.match(live, /class="[^"]*">live ticker question<\/span>/);
        const cards = [...live.matchAll(/<article class="res [\s\S]*?<\/article>/g)].map(([card]) => card);
        assert.deepEqual(cards.map(card => /class="res-q [^"]*">([^<]+)/.exec(card)?.[1]), titles);
        assert.deepEqual(cards.map(card => /class="pill pill-(upset|fav) /.exec(card)?.[1]),
          [undefined, "upset", "fav", undefined, undefined, undefined, undefined, "upset", undefined, undefined]);
        assert.match(cards[1], /class="res-tile res-win [^"]* res-yes [^"]*"[\s\S]*class="res-side [^"]*">YES<\/span><span class="res-px [^"]*">41<small class="[^"]*">%/);
        assert.match(cards[1], /Paid out <b class="[^"]*">42<\/b> credits to YES holders/);
        assert.match(cards[1], index === 0 ? /You won<\/span><b class="[^"]*">\+83,761/ : /You lost<\/span><b class="[^"]*">91,624/);
        assert.match(cards[0], /class="void-stamp [^"]*">VOID<\/span>[\s\S]*All trades reversed/);
        if (index === 0) assert.match(cards[0], /Your trades were reversed/);
        assert.match(live, /Some results couldn&#x27;t be shown/);
        assert.match(live, /id="result-all"[^>]*checked=""/);
        assert.deepEqual([...live.matchAll(/id="result-(\w+)"[^>]*>[^<]+ <b>(\d+)<\/b>/g)].map(([, kind, count]) => [kind, count]),
          [["all", "10"], ["bin", "4"], ["choice", "3"], ["void", "3"]]);
      }
    }
    assert.match(stderr, /Result render failed fixture-results-invalid-market Error: Fixture results market fault/);
    assert.match(stderr, /Result render failed broken-card Error: Creator profile lookup failed/);
    const reads = join(home, "state-reads");
    writeFileSync(reads, "");
    await requestRaw("/results", { cookie: memberCookie });
    assert.equal(readFileSync(reads, "utf8"), "open\n");
    rmSync(reads);
    writeFileSync(statePath, JSON.stringify(emptyState()));
    assert.match(await (await requestRaw("/results", { cookie: memberCookie })).text(), /No results yet/);
    context.diagnostic("Both populated HTML streams passed CSP with zero style attributes. Both live formats isolated balances and positions, and both prefetch modes omitted them.");
  });
  await context.test("built-in promos link to their destinations", async () => {
    const markup = await (await requestRaw("/", { cookie: memberCookie })).text();
    for (const destination of ["/faq#weekly-drop", "/me#bankruptcy", "/faq"]) {
      assert.ok(markup.includes(`data-promo-card="" href="${destination}"`), destination);
    }
    assert.match(markup, /<button[^>]*aria-label="Pause promos"[^>]*class="[^"]*motion-reduce:hidden/);
  });

  await context.test("lobby islands share one state read", async () => {
    const reads = join(home, "state-reads");
    writeFileSync(reads, "");
    const document = await (await requestRaw("/", { cookie: memberCookie })).text();
    const stateReads = readFileSync(reads, "utf8");
    rmSync(reads);
    assert.match(document, /class="wallet-n [^"]*">1,000<\/span><span class="[^"]*\bmax-\[480px\]:sr-only">credits</, "narrow phones still read the unit");
    assert.match(document, /class="board-empty [^"]*">No markets/);
    assert.equal(document.match(/<span class="[^"]*">No markets<\/span>/g)?.length, 1);
    assert.match(document, /class="ticker-scroll /);
    assert.doesNotMatch(document, /class="font-mono font-extrabold (?:yes|no) /);
    assert.equal(stateReads, "open\n");
  });
  await context.test("lobby prerender is shared and live HTML, RSC and prefetch isolate members", async () => {
    const filterCounts = (markup: string) => [...markup.matchAll(/id="filter-(\w+)"[^>]*>[^<]+ <b[^>]*>(\d+)<\/b>/g)]
      .map(([, name, count]) => [name, count]);
    const secondCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    const memberIds = ["U123", "U789"];
    const profiles = { U123: { name: "<Sam & Co>", image: "http://example.com/photo" }, U789: { name: "Jamie", image: "https://secure.gravatar.com/avatar/per884-fixture" }, U999: { name: 42, image: null }, UFAIL: { name: "Fixture render fault" } };
    const at = (hours: number) => new Date(authTime + hours * 3_600_000).toISOString();
    const player = (balance: number) => ({ balance, allowancePeriodStart: authTime, bankruptcyCount: 0, bankruptcyMonth: null });
    const post = { channel: "C123", ts: "10.01" };
    const id = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
    const market = (question: string, overrides: Partial<Market> = {}): Market => ({
      id: question, question, creatorId: "U123", excludedIds: [], criteria: "Fixture",
      jobDeclaration: "not-about-a-job", createdAt: at(-96), closeAt: at(72), earlyClosed: false,
      settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {}, ...overrides,
    });
    const entries = [
      market('<script>"&', { id, post, art: "sun", excludedIds: ["U123"], createdAt: at(-47), closeAt: at(71), liquidity: 50,
        outstanding: { YES: 1, NO: 0 }, positions: { U123: { shares: { YES: 123456, NO: 0 }, netCredits: 0 },
          U789: { shares: { YES: 0, NO: 654321 }, netCredits: 0 } } }),
      market("exact odds", { art: "coffee", liquidity: 1000, outstanding: { YES: 7600, NO: 0 } }),
      market("choice", { kind: "choice", choices: ["Alpha", "Zulu"], outstanding: { Alpha: 0, Zulu: 100 }, closeAt: at(-1) }),
      market("tied", { kind: "choice", choices: ["First", "Second"], outstanding: { First: 0, Second: 0 }, post: { ...post, ts: "bad" } }),
      market("shares", { outstanding: { YES: 7, NO: 3, extra: 20 }, creatorId: "U999", post: { ...post, channel: "bad" } }),
      market("zero", { liquidity: 1, outstanding: { YES: 20, NO: 0 } }),
      market("ten", { liquidity: 1000, outstanding: { YES: 2197, NO: 0 } }),
      market("over ten", { liquidity: 1000, outstanding: { YES: 2150, NO: 0 } }),
      market("early", { earlyClosed: true, liquidity: 1000, outstanding: { YES: 2197, NO: 0 },
        note: { text: "One outage so far", at: at(-1) } }),
      market("settled", { settlement: { status: "resolved", winner: "YES" } }),
      market("void", { settlement: { status: "voided" } }),
    ];
    const trade = (marketId: string, hours: number) => ({
      marketId, at: at(hours), userId: "U123", trade: "buy", side: "YES", shares: 1, credits: 1, prices: { YES: 5000, NO: 5000 },
    });
    const snapshot = { ...emptyState(), markets: Object.fromEntries(entries.map(entry => [entry.id, entry])),
      players: { U123: player(153579), U789: player(246802) },
      trades: [trade("ten", -1), trade("zero", -2), trade("zero", -24), trade("ten", -25), trade("ten", 1), trade("early", -1)] };
    writeFileSync(join(home, "directory.json"), JSON.stringify({ version: 1, channel: "C123", updatedAt: at(0), memberIds, profiles }));
    const shell = readFileSync(join(site, ".next/server/app/index.html"), "utf8");
    assert.match(shell, /Loading balance/);
    assert.doesNotMatch(shell, /<b class="(?:inline-grid|absolute) /);
    const pageSegment = readFileSync(join(site, ".next/server/app/index.segments" + layoutSegment + "/__PAGE__.segment.rsc"), "utf8");
    const markers = [/153,579|You hold 123,456 YES/, /246,802|You hold 654,321 NO/];
    for (const themeOverride of ["off", "auto", "valentines"]) {
      writeFileSync(statePath, JSON.stringify({ ...snapshot, themeOverride }));
      for (const [mode, fields] of [
        ["HTML", {}], ["RSC", { RSC: "1" }],
        ["route prefetch", { RSC: "1", "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": "/_tree" }],
        ["layout prefetch", { RSC: "1", "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": layoutSegment }],
        ["page prefetch", { RSC: "1", "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": layoutSegment + "/__PAGE__" }],
      ] as const) {
        for (const [index, cookie] of [memberCookie, secondCookie, ""].entries()) {
          const requestHeaders = { accept: "text/html", ...fields, cookie };
          let response = await requestRaw("/", requestHeaders);
          if (response.status === 307) response = await requestRaw(response.headers.get("location") ?? "", requestHeaders);
          const payload = await response.text();
          assert.equal(response.status, cookie || mode === "HTML" ? 200 : 401, mode);
          assert.equal(response.headers.get("cache-control"), "private, no-store", mode);
          assert.doesNotMatch(payload, markers[index === 0 ? 1 : 0], mode);
          if (!cookie || mode.endsWith("prefetch")) assert.doesNotMatch(payload, markers[index === 0 ? 0 : 1], mode);
          else {
            const [balance, holding] = markers[index].source.split("|");
            assert.match(payload, new RegExp(balance), mode);
            assert.match(payload, new RegExp(holding), mode);
          }
          if (!cookie || mode.endsWith("prefetch")) {
            assert.doesNotMatch(payload, /U123|U789|Sam &amp; Co|Jamie|per884-fixture|repeatCount|exact odds|data-theme|aria-current/, mode);
          }
          if (mode === "page prefetch" && cookie) {
            assert.match(response.headers.get("content-type") ?? "", /^text\/x-component/);
            assert.match(payload, /Loading markets/);
            assert.doesNotMatch(payload, /Loading balance/);
            assert.ok(payload === pageSegment, "Page prefetch must match the prerendered page segment");
          }
          if (mode !== "HTML" || !cookie) continue;
          assert.equal(payload.slice(0, shell.length), shell);
          const live = payload.slice(shell.length);
          checkHtml("populated lobby", parse(payload));
          if (themeOverride === "off") {
            assert.doesNotMatch(payload, /data-theme=/);
            assert.match(live, /class="theme-fx" hidden=""/);
          } else {
            const theme = themeOverride === "auto" ? "christmas" : themeOverride;
            const themedHeader = new RegExp(`data-theme="${theme}"><div class="theme-fx theme-fx-${theme}"[^>]*>[\\s\\S]*?<\/div><header class="`);
            assert.ok(themedHeader.test(live), `The ${theme} wrapper must enclose the decorations and header`);
          }
          if (index === 1) assert.match(payload, /class="av[^"]* av-ring" src="https:\/\/secure.gravatar.com\/avatar\/per884-fixture"/);
          assert.doesNotMatch(payload, /#trade"/, "without action config the lobby keeps Slack links");
          if (index === 1) assert.match(payload, /href="https:\/\/fixture\.slack\.com\/archives\/C123\/p1001"[^>]*>[\s\S]*?Bet in Slack/);
          if (index !== 0 || themeOverride !== "off") continue;
          const cards = [...payload.matchAll(/<article class="mkt is-(\w+) [^"]*">[\s\S]*?<\/article>/g)].map(([markup]) => markup);
          assert.deepEqual(cards.map(card => /class="mkt-q [^"]*">(?:<a[^>]+>)?([^<]+)/.exec(card)?.[1]),
            ["ten", "zero", "&lt;script&gt;&quot;&amp;", "exact odds", "tied", "shares", "over ten", "choice", "early"]);
          for (const [index, pattern] of [
            [0, /is-live[\s\S]*Longshot/], [1, /Most action[\s\S]*pays –[\s\S]*class="tile-px">0<small>%/],
            [2, /pill-soon[\s\S]*Closing soon[\s\S]*New[\s\S]*Can(?:'|&#x27;)t bet: (?:<!-- -->)?<a[^>]*href="\/players\/U123">&lt;Sam &amp; Co&gt;<\/a>[\s\S]*>51<small>%[\s\S]*>50<small>%[\s\S]*Open in Slack/],
            [3, />100<small>%[\s\S]*pays 2000\.00x[\s\S]*>&lt;1<small>%/],
            [5, /<span class="inline-flex min-w-0 items-center gap-2 wrap-anywhere"><span class="av [^"]*" aria-hidden="true">UP<\/span><span>by Unknown player<\/span><\/span>[\s\S]*<b class="[^"]*">10<\/b> shares in play[\s\S]*70% on YES/],
            [7, /is-locked[\s\S]*Awaiting result[\s\S]*>Zulu<\/span>[\s\S]*>Alpha<\/span>/], [8, /is-locked[\s\S]*Closed early/],
          ] as const) assert.match(cards[index], pattern);
          assert.match(cards[8], /early<\/h3>[\s\S]*One outage so far[\s\S]*Updated <time dateTime="[^"]+">[^<]+ ET<\/time>/);
          assert.doesNotMatch(cards[1] + cards[2], /Infinity|Bet in Slack|example\.com\/photo|<Sam|<script>/);
          assert.doesNotMatch(cards[4] + cards[6] + cards[8], /ch-fav|Longshot/);
          assert.deepEqual([...new Set(cards.join("").match(/href="[^"]+"/g))],
            ['href="/players/U123"', `href="/markets/${id}"`, 'href="https://fixture.slack.com/archives/C123/p1001"']);
          assert.match(payload, new RegExp(`aria-label="Closing soonest"[\\s\\S]*?>Last call<[\\s\\S]*?class="clock" data-close-at="${at(71)}"`));
          assert.deepEqual(live.match(/data-market-art="[^"]+"/g), ['data-market-art="sun"']);
          assert.match(live, /class="market-sleeve [^"]*"[\s\S]*?<svg class="market-art" data-market-art="sun"/);
          assert.match(live, /role="radiogroup" aria-label="Filter markets"/);
          assert.deepEqual(filterCounts(live), [["all", "9"], ["live", "7"], ["soon", "1"], ["locked", "2"]]);
          assert.match(live, /tabindex="0"><div class="ticker-scroll /);
          const ticker = /<div class="ticker-scroll [^>]*>([\s\S]*?)<\/div>/.exec(live)?.[1] ?? "";
          const links = [...ticker.matchAll(/<a ([^>]+)>/g)].map(([, attrs]) => ({
            href: /href="([^"]+)"/.exec(attrs)?.[1], tabIndex: /tabindex="([^"]+)"/.exec(attrs)?.[1],
          }));
          const paths = entries.filter(entry => !entry.settlement).map(entry => `/markets/${encodeURIComponent(entry.id)}`).sort();
          assert.deepEqual(links.slice(0, paths.length).map(({ href }) => href).sort(), paths);
          assert.deepEqual(links.slice(0, paths.length).map(({ tabIndex }) => tabIndex), paths.map(() => undefined));
          assert.deepEqual(links.slice(paths.length).map(({ href, tabIndex }) => `${href}:${tabIndex}`).sort(),
            [...paths, ...paths, ...paths].map(path => `${path}:-1`).sort());
          assert.match(live, /<b class="font-mono font-extrabold no [^"]*">NO 50%<\/b>/);
          assert.equal(live.match(/<span aria-hidden="true" class="[^"]*motion-reduce:hidden">/g)?.length, 3, "a repeat in each half and the duplicate half");
          assert.equal((live.match(/<a class="(?!wallet )[^"]*" href="\/me">/g) ?? []).length, 0, "the wallet is the only link to Me");
          assert.equal((live.match(/<a class="[^"]*" href="\/results">/g) ?? []).length, 2);
          assert.equal((live.match(/<a class="[^"]*" href="\/leaderboard">/g) ?? []).length, 2);
          assert.equal((live.match(/<a class="[^"]*" aria-current="page" href="\/">/g) ?? []).length, 2);
          assert.match(live, /<b class="inline-grid [^"]*">7<\/b>/);
          assert.match(live, /<b class="absolute [^"]*">7<\/b>/);
          assert.match(payload, /<a class="wallet [^"]*" href="\/me"/);
        }
      }
    }
    const withTrade = { ...snapshot, trades: [...snapshot.trades, trade("ten", -3)],
      markets: { ...snapshot.markets, broken: market("broken", { creatorId: "UFAIL" }) } };
    writeFileSync(statePath, JSON.stringify(withTrade));
    const changed = await (await requestRaw("/", { cookie: memberCookie })).text();
    assert.match(changed, /Most action<\/span>[\s\S]*?<h3 class="mkt-q [^"]*">ten<\/h3>/);
    assert.match(changed, /1 market couldn&#x27;t be shown/);
    assert.doesNotMatch(changed, /<h3 class="mkt-q [^"]*">broken/);
    const counts = changed.match(/<span class="live-dot [^"]*"><\/span>\d+ live · \d+ awaiting result|<b class="(?:inline-grid|absolute) [^"]*">\d+<\/b>/g);
    assert.deepEqual(counts?.map(text => text.replace(/ class="(inline-grid|absolute|live-dot) [^"]*"/, ' class="$1"')), [
      '<b class="inline-grid">8</b>', '<b class="absolute">8</b>', '<span class="live-dot"></span>8 live · 2 awaiting result',
    ]);
    assert.deepEqual(filterCounts(changed), [["all", "10"], ["live", "8"], ["soon", "1"], ["locked", "2"]]);
    writeFileSync(statePath, JSON.stringify({ ...snapshot, markets: { [id]: { ...snapshot.markets[id], closeAt: at(73) } } }));
    assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /aria-label="Closing soonest"[\s\S]*?>Closing next</);
    context.diagnostic(`Static shell matched the ${Buffer.byteLength(shell)}-byte prerender for both members and all three theme settings`);
    context.diagnostic("The live Christmas and Valentines wrappers enclosed the header and decorations.");
    context.diagnostic("The page prefetch matched its loading segment. The layout, tree and page prefetches and signed-out responses omitted member markers.");
    writeDirectory();
  });
  const marketId = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
  const marketPath = `/markets/${marketId}`;
  const player = { balance: 1000, allowancePeriodStart: authTime, bankruptcyCount: 0, bankruptcyMonth: null };
  const closeAt = new Date(authTime + 4 * 86_400_000).toISOString();
  const market: Market = { id: marketId, question: "Will the DJ play Mr. Brightside?", creatorId: "U123", excludedIds: [],
    criteria: "Before 9:00 PM ET", jobDeclaration: "not-about-a-job", createdAt: new Date(authTime).toISOString(), closeAt,
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 100, NO: 0 },
    positions: { U123: { shares: { YES: 1234, NO: 0 }, netCredits: -50 }, U789: { shares: { YES: 0, NO: 5678 }, netCredits: -60 } },
    post: { channel: "C123", ts: "10.01" } };
  const marketSnapshot = { ...emptyState(), players: { U123: player, U789: player } };
  await context.test("lobbies without events keep the original status controls", async lobbyCase => {
    lobbyCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, events: {}, markets: { [marketId]: market } }));
    const lobby = await (await requestRaw("/", { cookie: memberCookie })).text();
    assert.match(lobby, /wide:flex-row wide:items-end wide:justify-between"><div><h1[^>]*>Markets<\/h1>[\s\S]*?<div class="chips" role="radiogroup" aria-label="Filter markets"/);
    assert.match(lobby, /<label class="chip"><input[^>]*id="filter-all"[^>]*>All <b>1<\/b><\/label>/);
    assert.doesNotMatch(lobby, /lobby-event-picker|upcoming-events-title/);
  });
  await context.test("events directory, market sections and event chips render in the standalone site", async eventsCase => {
    eventsCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const date = (days: number) => new Date(authTime + days * 86_400_000).toISOString();
    const record = (name: string, starts: number, ends: number, kind: EventRecord["kind"] = "event"): EventRecord => ({
      id: randomUUID(), kind, name, description: "Only bets about the party.", startsAt: date(starts), endsAt: date(ends),
      createdAt: date(-4), updatedAt: date(-4), createdBy: "U123",
    });
    const current = record("Holiday party", -1, 2);
    const upcoming = record("Planning day", 2, 4);
    const past = record("Thanksgiving potluck", -3, 0);
    const league = record("Winter league", 3, 8, "league");
    const autumn = { ...record("Autumn league", 0, 1, "league"),
      startsAt: "2026-10-25T13:00:00.000Z", endsAt: "2026-12-06T14:00:00.000Z" };
    const eventPath = (event: EventRecord) => `/events/${event.id}`;
    const entries: Market[] = [
      { ...market, eventId: current.id },
      { ...market, id: randomUUID(), eventId: upcoming.id, question: "Second leg" },
      { ...market, id: randomUUID(), eventId: current.id, question: "Awaiting party result", closeAt: date(0) },
      { ...market, id: randomUUID(), eventId: current.id, question: "Settled party market", settlement: { status: "resolved", winner: "YES" } },
      { ...market, id: randomUUID(), eventId: past.id, question: "Settled potluck market", settlement: { status: "voided" } },
      { ...market, id: randomUUID(), eventId: randomUUID(), question: "Dangling event market" },
      { ...market, id: randomUUID(), question: "Unassigned market" },
    ];
    entries.push({ ...market, id: randomUUID(), eventId: current.id, question: "Mixed event parlay", decideAt: market.closeAt,
      legs: entries.slice(0, 2).map(({ id }) => ({ marketId: id, outcome: "YES" })) });
    entries.push({ ...market, id: randomUUID(), eventId: current.id, question: "Party closes soon", closeAt: date(1) });
    entries.push({ ...market, id: randomUUID(), eventId: league.id, question: "League opener" });
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot,
      featureFlags: { cosmetics: "everyone" }, players: {
        U123: { ...player, owned: ["color-blue"], equipped: { nameColor: "color-blue" } },
        U789: player,
      },
      events: Object.fromEntries([past, league, upcoming, current, autumn].map(event => [event.id, event])),
      markets: Object.fromEntries(entries.map(entry => [entry.id, entry])),
    }));
    const navigate = (path: string) => requestRaw(path, { cookie: memberCookie });
    const lobby = await (await navigate("/")).text();
    const rows = (markup: string) => [...markup.matchAll(/<article class="mkt [^"]*"[^>]*>[\s\S]*?<\/article>/g)]
      .map(([row]) => row);
    const rowFor = (entry: Market) => rows(lobby).find(row => row.includes(`href="/markets/${entry.id}"`)) ?? "";
    assert.ok(rowFor(entries[0]).includes(`href="/events/${current.id}"`));
    for (const entry of [entries[5], entries[6], entries.at(-1)!]) {
      assert.ok(rowFor(entry));
      assert.doesNotMatch(rowFor(entry), /href="\/events\//);
    }
    const feature = lobby.match(/<article[^>]*aria-label="Closing soonest"[\s\S]*?<\/article>/)?.[0];
    assert.ok(feature?.includes(`href="${eventPath(current)}"`));
    const panel = lobby.match(/<aside[^>]*aria-labelledby="upcoming-events-title"[\s\S]*?<\/aside>/)?.[0];
    assert.ok(panel);
    assert.match(panel, /Autumn league[\s\S]*?Week 6 of 6[\s\S]*?Holiday party/);
    assert.match(panel, /Holiday party[\s\S]*Ends in 2d 0h[\s\S]*Planning day[\s\S]*Starts in 2d 0h[\s\S]*Winter league[\s\S]*Preseason/);
    assert.doesNotMatch(panel, /Thanksgiving potluck/);
    const picker = lobby.match(/id="lobby-event-picker"[\s\S]*?<\/div>/)?.[0];
    assert.ok(picker);
    assert.doesNotMatch(picker, /Winter league|Autumn league/);
    assert.deepEqual(rows(await (await navigate(`/?event=${league.id}`)).text()), rows(lobby));
    for (const [status, shown] of [["all", [0, 2, 7, 8]], ["live", [0, 7, 8]], ["soon", [8]], ["locked", [2]]] as const) {
      const path = `/?event=${current.id}&status=${status}`;
      const filtered = await (await navigate(path)).text();
      checkHtml(path, parse(filtered));
      assert.equal(rows(filtered).length, shown.length, status);
      for (const index of shown) assert.ok(rows(filtered).some(row => row.includes(`href="/markets/${entries[index].id}"`)), status);
      assert.ok(filtered.includes(`href="${eventPath(current)}">View event`));
      assert.ok(filtered.includes(`href="${status === "all" ? "/" : `/?status=${status}`}">Clear</a>`));
      assert.doesNotMatch(filtered, /aria-label="Closing soonest"|aria-labelledby="upcoming-events-title"/);
    }
    const unknown = await (await navigate(`/?event=${randomUUID()}&status=soon`)).text();
    assert.deepEqual(rows(unknown), rows(await (await navigate("/?status=soon")).text()));
    assert.equal(rows(unknown).length, 1);
    const noMatches = await (await navigate(`/?event=${past.id}`)).text();
    assert.match(noMatches, /No markets match these filters\./);
    const directory = lobby.match(/<aside id="events-directory"[^>]* popover="auto"[\s\S]*?<\/aside>/)?.[0];
    assert.ok(directory, "the header has a native popover");
    assert.equal(lobby.match(/<aside id="events-directory"/g)?.length, 1);
    assert.equal(lobby.match(/<button[^>]*popovertarget="events-directory"/gi)?.length, 4);
    for (const [index, [group, event]] of ([["leagues", league], ["current", current], ["upcoming", upcoming], ["past", past]] as const).entries()) {
      const section = (directory.match(/<section[\s\S]*?<\/section>/g) ?? [])[index];
      assert.ok(section?.includes(`aria-labelledby="events-${group}"`) && section.includes(`href="${eventPath(event)}"`));
      if (group === "leagues") assert.doesNotMatch(section, /\d markets?/);
    }
    const response = await navigate(eventPath(current));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-security-policy"), headers["content-security-policy"]);
    const body = await response.text();
    checkHtml(eventPath(current), parse(body));
    const page = body.match(/<main[^>]*event-page[\s\S]*?<\/main>/)?.[0];
    assert.ok(page);
    assert.match(page, /Ends in 2d 0h[\s\S]*Only bets about the party\./);
    assert.doesNotMatch(page, /Standings|league-season/);
    assert.doesNotMatch(page, /href="\/create\?event=/);
    for (const [label, question] of [["Open markets", "Mr. Brightside"], ["Open parlays", "Mixed event parlay"],
      ["Awaiting result", "Awaiting party result"], ["Settled markets", "Settled party market"]]) {
      const section = page.match(new RegExp(`<section[^>]*aria-label="${label}"[\\s\\S]*?</section>`))?.[0];
      assert.ok(section && section.includes(question), label);
      if (label === "Settled markets") assert.match(section, /class="player-name-color ink-blue"/);
    }
    assert.match(page, /Second leg/);
    assert.ok(!page.includes(`href="/markets/${entries[1].id}"`), "the other event's leg appears only in the parlay");
    assert.doesNotMatch(page, /Settled potluck market|Dangling event market|Unassigned market/);
    const ended = await (await navigate(eventPath(past))).text();
    assert.match(ended, /Ended Dec 1, 2026[\s\S]*Settled potluck market/);
    assert.doesNotMatch(ended, /href="\/create\?event=/);
    const leaguePage = await (await navigate(eventPath(league))).text();
    checkHtml(eventPath(league), parse(leaguePage));
    assert.match(leaguePage, /league<\/span>[\s\S]*Preseason[\s\S]*Winter league<\/h1>/);
    const standings = leaguePage.match(/<section id="standings"[\s\S]*?<\/section>/)?.[0];
    assert.ok(standings?.includes("No settled bets yet."));
    assert.doesNotMatch(standings!, /<li\b/);
    assert.doesNotMatch(leaguePage, /href="#standings"/);
    assert.doesNotMatch(leaguePage.match(/<main[^>]*event-page[\s\S]*?<\/main>/)![0], /aria-label="(?:Open|Awaiting)|League opener/);
    const missing = await navigate(`/events/${randomUUID()}`);
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /<h1>Page not found<\/h1>/);
    for (const [entry, expected] of [[entries[0], true], [entries[5], false], [entries[6], false]] as const) {
      const markup = await (await navigate(`/markets/${entry.id}`)).text();
      const sleeve = markup.match(/<div class="market-sleeve[^>]*>[\s\S]*?<h1/)?.[0];
      assert.ok(sleeve);
      assert.equal(sleeve.includes(`href="${eventPath(current)}"`), expected);
    }
  });
  await context.test("league standings ignore a fully undone position and count a break-even bet", async leagueCase => {
    const dataDir = mkdtempSync(join(home, "engine-"));
    let now = authTime - 10;
    const options = { dataDir, now: () => now, adminIds: ["UOWNER"], buyFeeBasisPoints: 0 };
    let engine = openEngine(options);
    leagueCase.after(() => { engine[Symbol.dispose](); writeFileSync(statePath, JSON.stringify(emptyState())); });
    const league = engine.act("UOWNER", { kind: "createEvent", eventKind: "league", name: "Test league",
      description: "", startsAt: now, endsAt: now + 86_400_000 });
    const settle = (userId: string, undo: boolean) => {
      const { id: marketId, createdAt } = engine.act("UOWNER", { kind: "create",
        question: "Will the team win?", criteria: "Official result", closeAt: now + 60_000, decideAt: now + 120_000 });
      const quote = engine.act(userId, { kind: "quote", marketId, trade: "buy", side: "YES", amount: 1 });
      assert.equal(engine.act(userId, { kind: "confirm", quoteId: quote.id }).kind, "filled");
      now++;
      if (undo) engine.act("UOWNER", { kind: "undoTrades", marketId, startAt: createdAt, endAt: createdAt });
      engine.act("UOWNER", { kind: "close", marketId });
      engine.act("UOWNER", { kind: "resolve", marketId, winner: "YES" });
      writeFileSync(statePath, readFileSync(join(dataDir, "state.json")));
      return marketId;
    };
    const standingsPage = async () => {
      const response = await requestRaw(`/events/${league.id}`, { cookie: memberCookie });
      assert.equal(response.status, 200);
      const html = await response.text();
      const standings = html.match(/<section id="standings"[^>]*>[\s\S]*?<\/section>/)?.[0];
      assert.ok(standings);
      return { html, standings: standings.replaceAll("<!-- -->", "") };
    };
    settle("U123", true);
    const empty = await standingsPage();
    assert.match(empty.standings, /No settled bets yet\./);
    assert.doesNotMatch(empty.standings, /<li\b/);
    assert.doesNotMatch(empty.html, /href="#standings"/);
    const countedId = settle("U123", false);
    assert.equal(engine.act("U123", { kind: "balance" }).balance, 1000);
    const { standings } = await standingsPage();
    assert.match(standings, /1 settled bet[\s\S]*?>0<\/strong>/);
    assert.equal(standings.match(/<li\b/g)?.length, 1);
    const truncated = parseState(readFileSync(statePath));
    truncated.trades = [...Array(TRADE_LIMIT - truncated.trades.length).fill(truncated.trades[0]), ...truncated.trades];
    engine[Symbol.dispose]();
    writeFileSync(join(dataDir, "state.json"), JSON.stringify(truncated));
    engine = openEngine({ ...options, onLeagueFinal: async () => {} });
    now += 23 * 86_400_000;
    engine.saveFinalLeagues();
    const savedFinal = parseState(readFileSync(join(dataDir, "state.json")));
    assert.deepEqual([savedFinal.events?.[league.id].snapshot?.incomplete, savedFinal.players.U123.trophies, savedFinal.events?.[league.id].podium],
      [true, undefined, undefined]);
    engine.act("UOWNER", { kind: "deleteMarket", marketId: countedId, reason: "Remove scratch market", source: "site" }, randomUUID());
    writeFileSync(statePath, readFileSync(join(dataDir, "state.json")));
    const final = await standingsPage();
    const main = final.html.match(/<main[^>]*event-page[\s\S]*?<\/main>/)![0].replaceAll("<!-- -->", "");
    assert.match(main, /Final[\s\S]*Markets settled this season[\s\S]*Deleted market[\s\S]*YES won/);
    assert.match(final.standings, /Older trades are no longer in history/);
    assert.doesNotMatch(final.html, new RegExp(`aria-label="Rank |href="#standings"|href="/markets/${countedId}"`));
  });
  await context.test("lobby identifies parlay and conditional cards", async tagsCase => {
    tagsCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const legs = [market, ...["Will the band play an encore?", "Will anyone request a holiday song?"].map(question => ({ ...market, id: randomUUID(), question }))];
    const parlay: Market = { ...market, id: randomUUID(), question: "Will all three picks hit?", decideAt: closeAt,
      legs: legs.map(({ id }) => ({ marketId: id, outcome: "YES" })) };
    const conditional: Market = { ...market, id: randomUUID(), question: "Will people dance during the song?", decideAt: closeAt,
      condition: { marketId, outcome: "YES" } };
    const markets = Object.fromEntries([...legs, parlay, conditional].map(entry => [entry.id, entry]));
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, markets }));
    const html = await (await requestRaw("/", { cookie: memberCookie })).text();
    const cards = html.match(/<article class="mkt [^"]*">[\s\S]*?<\/article>/g) ?? [];
    const tagsFor = (id: string) => [...(cards.find(card => card.includes(`href="/markets/${id}"`)) ?? "")
      .matchAll(/>(Parlay|3 legs|Only if)<\/span>/g)].map(([, label]) => label);
    assert.deepEqual([tagsFor(parlay.id), tagsFor(conditional.id)], [["Parlay", "3 legs"], ["Only if"]]);
  });
  await context.test("market proxy sets status and Allow before streaming", async () => {
    const missing = "/markets/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, markets: { [marketId]: market, malformed: { ...market, id: "malformed" } } }));
    for (const [url, method, cookie, mode, status] of [
      [marketPath, "GET", memberCookie, "cors", 200], [missing, "GET", memberCookie, "cors", 404],
      ...["malformed", "toString", "__proto__", "%", `${marketId}/`].map(badId => [`/markets/${badId}`, "GET", memberCookie, "cors", 404] as const),
      ["/markets", "GET", memberCookie, "cors", 404], ["/markets/", "GET", memberCookie, "cors", 404],
      ...["POST", "HEAD", "OPTIONS"].map(method => [marketPath, method, memberCookie, "cors", 405] as const),
      [marketPath, "GET", "", "cors", 401], [marketPath, "GET", "", "navigate", 200], [marketPath, "GET", nonmemberCookie, "cors", 403],
    ] as const) {
      const fields = { host: config.host, cookie, "sec-fetch-mode": mode, accept: "text/html",
        ...(mode === "navigate" && { "sec-fetch-dest": "document" }) };
      const response = await requestRaw(url, fields, method);
      const body = await response.text();
      assert.equal(response.status, status, url);
      assert.equal(response.headers.get("allow"), status === 405 ? "GET" : null, url);
      assert.equal(response.headers.get("cache-control"), "private, no-store", url);
      if (status === 200 && cookie) assert.ok(body.includes(market.question));
      else if (status === 200) assert.match(body, /Sign in with Slack/);
      else if (status === 403) assert.match(body, /You need to be in #monyo-markets/);
      else if (status === 404) assert.match(body, /Market not found/);
      else assert.equal(body, "", url);
      context.diagnostic(`Market ${method} ${url} ${mode} ${cookie === memberCookie ? "member" : cookie ? "non-member" : "signed-out"}: ${response.status}`);
    }
    for (const url of [`/%6darkets/${marketId}`, `/markets/%2E/${marketId}`, `/markets/ignored/%2e%2e/${marketId}`,
      `/markets//${marketId}`, "/markets/../probe/balance"]) {
      for (const method of ["GET", "POST"]) {
        const fields = { host: config.host, cookie: memberCookie };
        const response = await requestRaw(url, fields, method);
        const status = method === "POST" && url.startsWith("/markets/") ? 405 : 404;
        assert.deepEqual([response.status, response.headers.get("allow")], [status, status === 405 ? "GET" : null], `${method} ${url}`);
      }
    }
    const socket = createConnection({ host, port, signal: context.signal });
    socket.write(`GET ${missing} HTTP/1.1\r\nHost: ${config.host}\r\nCookie: ${memberCookie}\r\nConnection: close\r\n\r\n`);
    const wire = await text(socket);
    assert.match(wire, /^HTTP\/1\.1 404 Not Found\r\n[\s\S]*?\r\n\r\n(?:[0-9a-f]+\r\n)?<!doctype html>/);
    context.diagnostic(`Market wire begins ${wire.split("\r\n", 1)[0]}`);
    rmSync(join(home, "directory.json"));
    try {
      const fields = { host: config.host, cookie: memberCookie };
      const response = await requestRaw(marketPath, fields);
      assert.equal(response.status, 503);
      assert.match(await response.text(), /check channel membership/);
      context.diagnostic("Market with missing directory snapshot: 503");
    } finally {
      writeDirectory();
    }
  });
  await context.test("market islands render market details and isolate private positions", async () => {
    const secondCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    writeFileSync(join(home, "directory.json"), JSON.stringify({ version: 1, channel: "C123", updatedAt: market.createdAt,
      memberIds: ["U123", "U789"], profiles: { U123: { name: "Sam" } } }));
    const save = (overrides?: Partial<Market>, trades: TradeRecord[] = []) => writeFileSync(statePath, JSON.stringify({
      ...marketSnapshot, markets: { [marketId]: { ...market, ...overrides } }, trades,
    }));
    const marketHtml = async () => {
      const response = await requestRaw(marketPath, { cookie: memberCookie });
      assert.equal(response.status, 200);
      const body = await response.text();
      checkHtml("market", parse(body));
      return body;
    };
    save();
    const reads = join(home, "state-reads");
    writeFileSync(reads, "");
    writeFileSync(join(home, "state-replacement.json"), JSON.stringify(emptyState()));
    let body: string;
    try {
      body = await marketHtml();
      assert.ok(!body.includes("Market not found"), "a snapshot replacement produced Market not found in a 200 response");
      assert.ok(body.includes(market.question), "the render must use the market checked by the proxy");
      assert.equal(readFileSync(reads, "utf8"), "open\n");
    } finally {
      rmSync(reads);
    }
    assert.equal((await requestRaw(marketPath, { cookie: memberCookie })).status, 404);
    save();
    const shell = readFileSync(join(site, ".next/server/app/markets/[id].html"), "utf8");
    assert.equal(body.slice(0, shell.length), shell);
    assert.doesNotMatch(shell, /Brightside|1,234|5,678/);
    assert.match(body, /data-theme="christmas"><div class="theme-fx theme-fx-christmas"[\s\S]*?<header class="/);
    assert.match(body, /Now 73%[\s\S]*Chart starts with the next bet/);
    assert.doesNotMatch(body, /class="trade-point /);
    assert.match(body, /href="https:\/\/fixture\.slack\.com\/archives\/C123\/p1001"[^>]*>[\s\S]*?Bet in Slack/);
    assert.ok(body.includes(`data-close-at="${closeAt}"`));
    assert.doesNotMatch(body, />Decided by<\/dt>/);
    save({ decideAt: "2027-01-03T04:59:00.000Z" });
    assert.match(await marketHtml(), /<dt class="[^"]*">Decided by<\/dt><dd class="[^"]*">Sat, Jan 2, 11:59 PM(?:<!-- -->)? ET<\/dd>/);
    save();
    for (const [index, cookie] of [memberCookie, secondCookie, ""].entries()) {
      for (const [mode, fields] of [
        ["HTML", { accept: "text/html" }], ["RSC", { RSC: "1" }],
        ...["/_tree", layoutSegment, layoutSegment + "/markets/$d$id/__PAGE__"].map(segment => [segment, { RSC: "1", "Next-Router-Prefetch": "1",
          "Next-Router-Segment-Prefetch": segment }] as const),
      ] as const) {
        const requestHeaders = { ...fields, cookie };
        let response = await requestRaw(marketPath, requestHeaders);
        if (response.status === 307) response = await requestRaw(response.headers.get("location") ?? "", requestHeaders);
        const payload = await response.text();
        assert.equal(response.status, cookie || mode === "HTML" ? 200 : 401, mode);
        assert.equal(response.headers.get("cache-control"), "private, no-store", mode);
        if (cookie && mode !== "HTML") assert.match(response.headers.get("content-type") ?? "", /^text\/x-component/);
        if (!cookie || mode.startsWith("/")) assert.doesNotMatch(payload, /Brightside|data-theme|viewerId|repeatCount/);
        const markers = [/1,234/, /5,678/, /1,234|5,678/];
        assert.doesNotMatch(payload, markers[index === 0 ? 1 : 0], mode);
        if (!cookie || mode.startsWith("/")) assert.doesNotMatch(payload, markers[index], mode);
        else assert.match(payload, markers[index], mode);
      }
    }
    const trade = (marketId: string, yes: number): TradeRecord => ({ marketId, at: market.createdAt, userId: "U123",
      trade: "buy", side: "YES", shares: 1, credits: 1, prices: { YES: yes, NO: 10_000 - yes } });
    save({}, [trade(marketId, 5000), trade("other", 8300), trade(marketId, 7500), trade(marketId, 6250)]);
    const plotted = await marketHtml();
    assert.deepEqual([...plotted.matchAll(/class="trade-point (?:[^"]* )?yes(?: [^"]*)?" cx="([^"]+)" cy="([^"]+)"[^>]*><title>YES (\d+)%/g)]
      .map(match => match.slice(1)), [["28", "92", "50"], ["303", "52", "75"], ["578", "72", "63"]]);
    assert.doesNotMatch(plotted, /Chart starts with the next bet/);
    save({ kind: "choice", choices: ["Alpha", "Beta", "Zeta", "Omega"],
      outstanding: { Alpha: 0, Beta: 20, Zeta: 40, Omega: 60 }, positions: {} });
    assert.deepEqual([...((await marketHtml()).matchAll(/class="ch-label">([^<]+)/g))].map(match => match[1]),
      ["Omega", "Zeta", "Beta", "Alpha"]);
    save({ post: { channel: "C123", ts: "\ud800" }, criteria: "<script>" });
    const malformed = await marketHtml();
    assert.match(malformed, /&lt;script&gt;/);
    assert.doesNotMatch(malformed, /<script>|\/archives\/|Bet in Slack/);
    save({ settlement: { status: "voided" } }, [trade(marketId, 7500)]);
    assert.deepEqual((await marketHtml()).match(/class="(?:mk-void|tile tile-(?:yes|no)|trade-point(?= (?:[^"]* )?yes[ "]))\b|<p class="[^"]*">All trades reversed<\/p>/g),
      ['class="mk-void', '<p class="text-text-2">All trades reversed</p>', 'class="trade-point']);
    save({ settlement: { status: "voided" } });
    assert.deepEqual((await marketHtml()).match(/<p>No recorded trades<\/p>|Now \d+%|Starts soon|Chart starts with the next bet/g),
      ["<p>No recorded trades</p>"]);
    save({ positions: { U123: { shares: { YES: 0, NO: 0 }, netCredits: -24 } } });
    assert.match(await marketHtml(), /<p>No shares<\/p><div class="mypos-net [^"]*"><span>Net credits<\/span><b class="[^"]*">-24<\/b>/);
    const artPattern = /<svg class="market-art" data-market-art="([^"]+)"[^>]*aria-hidden="true"[^>]*>([\s\S]+?)<\/svg>/;
    for (const [question, art] of [["Coffee while the DJ spins vinyl?", "record"], ["Will we get COFFEE?", "coffee"],
      ["Will the train arrive?", "train"], ["Will training finish?", "neutral"],
      ["Record present party sun die hours minutes", "neutral"], ["Will it be sunny?", "sun"]]) {
      save({ question });
      const payload = await marketHtml();
      assert.ok([...payload.matchAll(/<h1 class="mk-q [^"]*">([^<]*)<\/h1>/g)].some(([, heading]) => heading === question), question);
      assert.equal(payload.match(artPattern)?.[1], art, question);
    }
    assert.equal(pickMarketArt(""), "neutral");
    const drawings = new Set<string>();
    for (const art of MARKET_ART_IDS) {
      save({ art });
      const drawing = (await marketHtml()).match(artPattern);
      assert.equal(drawing?.[1], art);
      assert.match(drawing[2], /<(path|rect|ellipse|circle) /);
      drawings.add(drawing[2]);
    }
    assert.equal(drawings.size, MARKET_ART_IDS.length);
    writeDirectory();
    context.diagnostic(`Market prerender bytes: ${Buffer.byteLength(shell)}. Snapshot replacement preserved the market in flight and returned 404 on the next request. One state read. Both members isolated in HTML, RSC and both prefetch segments. Charts passed served-stream CSP.`);
  });
  await context.test("bot-created markets use the bundled Bonyo avatar", async () => {
    const previous = readFileSync(statePath);
    try {
      writeFileSync(statePath, JSON.stringify({
        ...marketSnapshot, botUserId: "UBOT", markets: { [marketId]: { ...market, creatorId: "UBOT" } },
      }));
      const response = await requestRaw(marketPath, { cookie: memberCookie });
      assert.equal(response.status, 200);
      const markup = await response.text();
      assert.match(markup, /class="mk-creator[^"]*"><img[^>]*src="\/bonyo-idle-still\.webp"[^>]*alt="Monyo Markets"/);
      assert.doesNotMatch(markup, /href="\/players\/UBOT"/);
      const asset = await requestRaw("/bonyo-idle-still.webp", { cookie: memberCookie });
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get("content-type"), "image/webp");
    } finally {
      writeFileSync(statePath, previous);
    }
  });

  await context.test("standalone announcement dismissal validates the form and hides only the matching announcement", async () => {
    const id = "a".repeat(32);
    const announcement = { id, text: '<news "here">', setAt: new Date(authTime).toISOString(), setBy: "U123" };
    const save = (value: typeof announcement | undefined) => writeFileSync(statePath, JSON.stringify({ ...emptyState(), announcement: value }));
    const lobby = async (cookie = memberCookie) => (await requestRaw("/", { cookie })).text();
    save(announcement);
    const before = await lobby();
    assert.match(before, /<form class="announcement [^"]*" action="\/announcement\/dismiss" method="post"><span>&lt;news &quot;here&quot;&gt;<\/span>/);
    const csrf = /name="csrf" value="([\da-f]{64})"/.exec(before)?.[1];
    assert.ok(csrf && before.includes(`name="id" value="${id}"`));
    const body = `csrf=${csrf}&id=${id}`;
    const form = { cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded" };
    const path = "/announcement/dismiss?return=https://elsewhere.example";
    async function vector(expected: number, value: string, overrides: Record<string, string> = {}, method = "POST", target = path, expectedCookie?: string) {
      const headers = { host: config.host, ...form, ...overrides };
      const next = await requestRaw(target, headers, method, method === "POST" ? value : undefined);
      assert.equal(next.status, expected, `${method} ${target}`);
      const responseBody = await next.text();
      if (overrides.cookie === nonmemberCookie) assert.match(responseBody, /You need to be in #monyo-markets/);
      else assert.equal(responseBody, "");
      for (const [name, value] of Object.entries(legacySiteHeaders)) assert.equal(next.headers.get(name), value, name);
      assert.deepEqual(next.headers.getSetCookie(), expectedCookie ? [expectedCookie] : []);
      assert.equal(next.headers.get("location"), expected === 303 ? authOrigin + "/" : null);
      assert.equal(next.headers.get("allow"), expected === 405 ? "POST" : null);
    }
    for (const [status, value, override] of [
      [403, body, { origin: "https://elsewhere.example" }], [403, body, { origin: "" }],
      [403, body, { "sec-fetch-site": "same-site" }], [403, `csrf=bad&id=${id}`, {}],
      [400, "", {}], [400, "csrf=%FF", {}], [400, `${body}&id=${id}`, {}],
      [400, `csrf=${csrf}`, {}], [400, `csrf=${csrf}&id=bad`, {}], [400, `${body}&extra=yes`, {}],
      [415, body, { "content-type": "text/plain" }], [413, "z".repeat(2049), { "transfer-encoding": "chunked" }],
      [401, body, { cookie: "" }], [403, body, { cookie: nonmemberCookie }],
    ] as const) await vector(status, value, override);
    await vector(400, body, {}, "POST", "http://authority.example/announcement/dismiss");
    await vector(400, body, {}, "POST", "/announcement/dismiss?x=%FF");
    await vector(405, "", {}, "OPTIONS");
    for (const [partial, status] of [[body, 408], ["z".repeat(2049), 413]] as const) {
      const open = await requestRaw(path, { ...form, "transfer-encoding": "chunked" }, "POST", partial, false);
      assert.deepEqual([open.status, open.headers.get("connection")], [status, "close"]);
    }
    const cookie = `__Host-monyo-announcement=${id}; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`;
    await vector(303, body, { "sec-fetch-site": "same-origin" }, "POST", path, cookie);
    const dismissed = `${memberCookie}; ${cookie.split(";")[0]}`;
    assert.doesNotMatch(await lobby(dismissed), /class="announcement /);
    save({ ...announcement, id: "b".repeat(32), text: "Replacement announcement" });
    assert.match(await lobby(dismissed), /<span>Replacement announcement<\/span>[\s\S]*name="id" value="b{32}"/);
    await vector(303, body);
    save({ ...announcement, id: "malformed" });
    assert.doesNotMatch(await lobby(), /class="announcement /);
    save(undefined);
  });
  await context.test("Next profiles set status and keep private positions in the viewer's stream", async test => {
    const otherCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    writeFileSync(join(home, "directory.json"), JSON.stringify({
      version: 1, channel: "C123", updatedAt: new Date(authTime).toISOString(), memberIds: ["U123", "U789", "W777"],
      profiles: { U123: { name: "<Profile & One>" }, U789: { name: "Profile Two" } },
    }));
    const day = (offset: number) => new Date(authTime + offset * 86_400_000).toISOString();
    const position = (yes: number, no: number, netCredits: number) => ({ shares: { YES: yes, NO: no }, netCredits });
    const market = (question: string, positions: Market["positions"], settlement: Market["settlement"] = null): Market => ({
      id: question, question, criteria: question, creatorId: "U789", excludedIds: [], jobDeclaration: "not-about-a-job",
      createdAt: day(-10), closeAt: day(2), earlyClosed: false, settlement, liquidity: 100, outstanding: { YES: 75, NO: 10 }, positions,
    });
    const player = (balance: number) => ({ balance, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null });
    const trophies = [{ leagueId: randomUUID(), leagueName: "Q1 & 2027", place: 1, awardedAt: day(-1) }];
    const snapshot = { ...emptyState(), themeOverride: "valentines", players: { U123: { ...player(962), trophies }, U789: player(1200), U555: player(1000) },
      markets: {
        won: market("First settlement", { U123: position(75, 0, 34) }, { status: "resolved", winner: "YES", settledAt: day(-1) }),
        lost: market("Second settlement", { U123: position(10, 10, -9) }, { status: "resolved", winner: "YES" }),
        voided: market("Third settlement", { U123: position(0, 0, 0) }, { status: "voided", settledAt: day(-4) }),
        open: market("Open question", { U123: position(75, 0, -41), U789: position(0, 10, -789123) }),
        private: market("Second open question", { U123: position(1, 0, -465739) }),
      },
    };
    writeFileSync(statePath, JSON.stringify(snapshot));
    const get = async (path: string, cookie = memberCookie) => (await requestRaw(path, { cookie })).text();
    async function checkProfile(method: string, url: string, cookie: string, status: number, accept = "*/*") {
      const headers = { host: config.host, cookie, accept };
      const next = await requestRaw(url, headers, method);
      assert.deepEqual([next.status, next.headers.get("allow"), next.headers.get("location")],
        [status, status === 405 ? "GET" : null, null], `${method} ${url}`);
      assert.equal(next.headers.get("cache-control"), "private, no-store");
      const body = await next.text();
      if (status === 200 && !cookie) assert.match(body, /Sign in with Slack/);
      if (status === 403) assert.match(body, /You need to be in #monyo-markets/);
      if (status === 503) assert.match(body, /check channel membership/);
      test.diagnostic(`${method} ${url} ${cookie === "" ? "signed-out" : cookie === nonmemberCookie ? "non-member" : "member"}: ${status}`);
    }
    for (const [path, status] of [
      ["/me", 200], ["/players/U123", 200], ["/players/W777", 200], ["/players/U555", 200],
      ["/players/%55123", 200], ["/players/../players/U123", 200], ["/players\\U123", 200],
      ["/players/U999", 404], ["/players/%20", 404], ["/players/%2fU123", 404], ["/players/%2555123", 404],
      ["/players/%FF", 400], ["/players/%ZZ", 400], ["/me?query=%FF", 400], ["/players", 404], ["/me/", 404],
      ["/players/U123/", 404], ["/players//U123", 404], ["//players/U123", 400], ["http://fixture.example/me", 400],
    ] as const) await checkProfile("GET", path, otherCookie, status);
    await checkProfile("POST", "/players/U123/", otherCookie, 404);
    for (const path of ["/%6de", "/m%65", "/%70layers/U123", "/%70layers/U999", "/%6de/", "/%70layers/U123/"])
      await checkProfile("GET", path, memberCookie, 404);
    for (const path of ["/ME", "/Me", "/%4de", "/PLAYERS/U123", "/Players/U123"]) await checkProfile("GET", path, memberCookie, 404);
    for (const path of ["/%6de", "/pla%79ers/U123", "/ME"]) await checkProfile("POST", path, memberCookie, 404);
    for (const path of ["/markets/../me", "/markets/../players/U123", "/markets/%2e%2e/players/%55123"]) {
      await checkProfile("GET", path, memberCookie, 404);
      await checkProfile("POST", path, memberCookie, 405);
    }
    for (const path of ["/me", "/players/U123", "/players/U999"]) {
      for (const method of ["POST", "HEAD", "OPTIONS", "PUT", "PATCH", "DELETE", "COPY", "TRACE"]) await checkProfile(method, path, memberCookie, 405);
      await checkProfile("GET", path, "", 200, "text/html");
      await checkProfile("GET", path, "", 401);
      await checkProfile("GET", path, nonmemberCookie, 403);
    }
    const own = await get("/me");
    const publicProfile = await get("/players/U123", otherCookie);
    for (const profile of [own, publicProfile]) assert.match(profile, /Q1 &amp; 2027 champion<\/li>/);
    for (const pattern of [/\+25 settled/, /1W · 1L · 1 void/, /Open positions/, /75 YES/, /Bust line 50/,
      /<dt>Stored balance<\/dt><dd><svg[^]*?<\/svg>962<\/dd>/, /<dt>Net if won<\/dt><dd class="text-yes">\+34<\/dd>/]) assert.match(own, pattern);
    for (const pattern of [/behind you/, /First settlement/, /Open question/]) assert.match(publicProfile, pattern);
    assert.doesNotMatch(publicProfile, /Open positions|Bust line|If YES wins|Net if won|Stored balance|>962<|\/auth\/logout/);
    assert.match(own, /<head>[^]*<script src="\/color-mode\.js\?v=[0-9a-f]{12}"><\/script>[^]*<\/head>/);
    const [signOut, ...extra] = own.matchAll(/<form class="sign-out" action="([^"]+)" method="post"><button>Sign out<\/button>/g);
    assert.deepEqual(extra, []);
    const logout = await requestRaw(signOut[1], { cookie: memberCookie, origin: authOrigin }, "POST");
    assert.deepEqual([logout.status, logout.headers.getSetCookie()], [303, [signer.clear(SESSION_COOKIE)]]);
    assert.match(own, /data-theme="valentines"><div class="theme-fx theme-fx-valentines"[^>]*><span class="snow-layer" hidden=""><\/span><\/div><header class="/);
    const reads = join(home, "state-reads");
    writeFileSync(reads, "");
    assert.match(await get("/players/%55123", otherCookie), /<h1 class="pcard-name [^"]*"><span>&lt;Profile &amp; One&gt;/);
    assert.equal(readFileSync(reads, "utf8"), "open\n");
    rmSync(reads);
    for (const [path, owner] of [["/me", "both"], ["/players/U123", "first"], ["/players/U789", "other"]]) {
      const segment = path === "/me" ? "/me/__PAGE__" : "/players/$d$id/__PAGE__";
      for (const prefetch of [null, "", "/_tree", layoutSegment, layoutSegment + segment]) {
        const fields = prefetch === null ? {} : { RSC: "1", ...(prefetch &&
          { "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": prefetch }) };
        const payloads = await Promise.all([memberCookie, otherCookie].map(async cookie => {
          let response = await requestRaw(path, { cookie, ...fields });
          const location = response.headers.get("location");
          if (response.status === 307 && location) response = await requestRaw(location, { cookie, ...fields });
          assert.equal(response.status, 200, JSON.stringify({ path, prefetch, location }));
          assert.equal(response.headers.get("cache-control"), "private, no-store");
          if (prefetch !== null) assert.match(response.headers.get("content-type") ?? "", /^text\/x-component/);
          return response.text();
        }));
        for (const [index, payload] of payloads.entries()) {
          const markers = [/465,739/, /789,123/];
          assert.doesNotMatch(payload, markers[1 - index]);
          if (prefetch || (owner !== "both" && owner !== (index === 0 ? "first" : "other"))) assert.doesNotMatch(payload, markers[index]);
          else assert.match(payload, markers[index]);
          if (prefetch === null) checkHtml(path, parse(payload));
          if (prefetch === layoutSegment + segment) assert.match(payload, /Loading profile/);
        }
      }
    }
    test.diagnostic("24 responses covered two members in HTML, RSC, and both prefetch segments. Prefetch carried zero private holding markers.");
    rmSync(statePath);
    await checkProfile("GET", "/me", memberCookie, 200);
    await checkProfile("GET", "/players/U123", otherCookie, 200);
    snapshot.players.U123.balance = Number.MAX_SAFE_INTEGER;
    snapshot.markets.open.positions.U123.shares.NO = 1;
    writeFileSync(statePath, JSON.stringify(snapshot));
    assert.match(await get("/me"), /<dt>Equity<\/dt><dd>Unavailable<\/dd>[\s\S]*\+25 settled[\s\S]*First settlement/);
    snapshot.markets.open.id = snapshot.markets.won.id;
    snapshot.markets.open.positions.U123.shares.YES = 71;
    writeFileSync(statePath, JSON.stringify(snapshot));
    const collision = await get("/players/U123", otherCookie);
    assert.match(collision, /\+25 settled/);
    assert.doesNotMatch(collision, /71 YES/);
    rmSync(join(home, "directory.json"));
    await checkProfile("GET", "/players/U123", memberCookie, 503);
    writeDirectory();
    writeFileSync(statePath, JSON.stringify(emptyState()));
  });
  const oddTarget = await requestRaw("http://authority.example/log-probe?log-query#log-fragment");
  const authRequest = (path: string, method?: string) => requestRaw(path, quotaHeaders, method);
  for (const method of ["HEAD", "PUT"]) {
    for (let count = 0; count < 40; count++) {
      const response = await authRequest("/auth/start", method);
      assert.equal(response.status, 405, `${method} /auth/start request ${count + 1}`);
      assert.deepEqual(response.headers.getSetCookie(), []);
    }
  }
  for (let count = 0; count < 30; count++) assert.equal((await authRequest("/auth/start")).status, 302);
  assert.equal((await authRequest("/auth/callback")).status, 429);
  const privateStrings = /Loading balance|lobby-shell|Stream error fixture/;
  assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), privateStrings);
  for (const path of ["/", "/faq", "/me", "/leaderboard", "/results", "/markets", "/markets/unknown", "/markets/unknown/", "/players/U123",
    "/probe/balance", "/announcement/dismiss", "/auth/logout", "/refused", "/stream-error", "/server-error", "/missing-page"]) {
    for (const cookie of ["", nonmemberCookie]) {
      const fields = { host: config.host, cookie, "sec-fetch-mode": "cors", accept: "text/html" };
      const status = !cookie ? 401 : path === "/auth/logout" ? 405 : 403;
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
  assert.equal((await requestRaw("/", { cookie: memberCookie })).status, 503);
  assert.equal((await requestRaw("/markets/unknown/", { cookie: memberCookie })).status, 503);
  const logout = await requestRaw("/auth/logout", { cookie: memberCookie, origin: authOrigin }, "POST");
  assert.equal(logout.status, 303, "logout works without the directory");
  assert.deepEqual(logout.headers.getSetCookie(), [signer.clear(SESSION_COOKIE)]);
  const from = (ip: string) => requestRaw("/auth/start", { "cf-connecting-ip": ip });
  for (let count = 0; count < 30; count++) assert.equal((await from("2001:db8:abcd::1")).status, 302);
  assert.equal((await from("2001:0DB8:ABCD:0000:ffff::2")).status, 429);
  for (const ip of ["2001:db8:abcd:1::1", "192.0.2.16"]) assert.equal((await from(ip)).status, 302);
  assert.match(stdout, new RegExp(`^GET /log-probe ${oddTarget.status}$`, "m"));
  assert.doesNotMatch(stdout + stderr, /private-query-marker|code=member|state=fixture-state|authority\.example|log-query|log-fragment/);
  await disabled.stop();
  writeDirectory();

  await context.test("results with no initial state snapshot sends 500 before the shell", async () => {
    rmSync(statePath);
    const cold = await startServer();
    try {
      const response = await requestRaw("/results", { cookie: memberCookie });
      assert.deepEqual([response.status, response.headers.get("cache-control"), await response.text()], [500, "private, no-store", ""]);
    } finally { await cold.stop(); }
  });

  await context.test("Bonyo's enabled chat button and JSON response follow the site's CSP", async () => {
    writeFileSync(statePath, JSON.stringify(emptyState()));
    const helper = httpServer(async (request, response) => {
      assert.equal(request.url, "/v1/complete");
      assert.equal(JSON.parse(await text(request)).model, "haiku");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ text: "Leaf it to me." }));
    }).listen(0, host);
    context.after(() => { helper.closeAllConnections(); helper.close(); });
    await once(helper, "listening");
    const address = helper.address();
    assert.ok(address && typeof address === "object");
    const enabled = await startServer({ MODEL_HELPER_URL: `http://${host}:${address.port}`, MODEL_HELPER_TOKEN: "fixture" });
    try {
      const markup = await (await requestRaw("/faq", { cookie: memberCookie })).text();
      assert.match(markup, /<button[^>]*aria-label="Ask Bonyo"/);
      checkHtml("/faq", parse(markup));
      for (const method of ["OPTIONS", "GET"]) {
        const response = await requestRaw("/bonyo/chat", {}, method);
        assert.equal(response.status, 401);
        assert.equal(response.headers.get("content-security-policy"), headers["content-security-policy"]);
      }
      const signedIn = await requestRaw("/bonyo/chat", { cookie: memberCookie });
      assert.deepEqual([signedIn.status, signedIn.headers.get("allow")], [405, "POST"]);
      const logStart = stdout.length;
      const response = await requestRaw("/bonyo/chat", {
        cookie: memberCookie, origin: authOrigin, "content-type": "application/json",
      }, "POST", JSON.stringify({ message: "A private question", history: [] }));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-security-policy"), headers["content-security-policy"]);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(JSON.parse(await response.text()), { reply: "Leaf it to me." });
      while (!/^\{"outcome":"ok","durationMs":\d+\}\n/m.test(stdout.slice(logStart))) {
        await once(enabled.output, "data", { signal: context.signal });
      }
    } finally {
      await enabled.stop();
    }
    assert.match(stdout, /^\{"outcome":"ok","durationMs":\d+\}$/m);
    assert.doesNotMatch(stdout + stderr, /A private question|Leaf it to me|POST \/bonyo\/chat/);
  });

  const actionSecret = "fixture action secret".repeat(2);
  await context.test("standalone admin and Shop actions reach the offline bot listener", async proof => {
    const allowanceBuyer = "U789";
    const ownedTitle = "title-the-oracle";
    writeDirectory("C123", authTime, ["U123", "U456", allowanceBuyer]);
    writeFileSync(statePath, JSON.stringify({ ...emptyState(), moderators: [allowanceBuyer],
      players: { U123: { balance: 1000, allowancePeriodStart: authTime, bankruptcyCount: 0, bankruptcyMonth: null,
        owned: [ownedTitle], equipped: { title: ownedTitle } }, [allowanceBuyer]: { balance: 150, allowancePeriodStart: authTime - 7 * 86_400_000,
        bankruptcyCount: 0, bankruptcyMonth: null } } }));
    const { engine, handlers } = openOfflineSlackMarket(slackConfig({
      DATA_DIR: home, SLACK_MODE: "off", MARKET_CHANNEL_ID: "C123", ADMIN_USER_IDS: "U123",
    }), () => authTime, () => 0);
    const event = engine.act("U123", { kind: "createEvent", eventKind: "league", name: "Deletion league", description: "",
      startsAt: authTime - 60_000, endsAt: authTime + 120_000 });
    const { id } = engine.act("U123", { kind: "create", question: "Scratch deletion market?", criteria: "Check the record",
      closeAt: authTime + 60_000, decideAt: authTime + 120_000 });
    for (const [actor, side, amount] of [["U123", "YES", 50], ["U456", "NO", 100]] as const) {
      const quote = engine.act(actor, { kind: "quote", marketId: id, trade: "buy", side, amount });
      assert.equal(engine.act(actor, { kind: "confirm", quoteId: quote.id }).kind, "filled");
    }
    const balances = () => ["U123", "U456"].map(actor => engine.readBalance(actor).player?.balance);
    const before = balances();
    const listener = await startActionListener({ secret: actionSecret, host, port: 0 }, {
      now: () => authTime, startedAt: authTime - 5000, checkMember: handlers.checkMember, readBalance: engine.readBalance,
      trade: handlers.siteTrade, manage: handlers.siteManage, shop: handlers.siteShop,
    });
    proof.after(() => listener[Symbol.asyncDispose]());
    proof.after((await startServer({ ACTION_PORT: String((listener.address() as typeof address).port),
      ACTION_HOST: host, ACTION_SECRET: actionSecret })).stop);
    proof.after(() => { engine[Symbol.dispose](); writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    const editor = await (await requestRaw(`/admin?tab=events&edit=${event.id}`, { cookie: memberCookie })).text();
    assert.match(editor, /<fieldset disabled=""/);
    assert.doesNotMatch(editor, /Move markets into or out of this event/);
    const getField = (name: string) => new RegExp(`name="${name}"[^>]*value="([^"]+)"`).exec(editor)![1];
    const eventSave = await requestRaw("/admin/events/submit", {
      cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded",
    }, "POST", new URLSearchParams({ csrf: getField("csrf"), request: getField("request"), kind: "league",
      eventId: event.id, updatedAt: event.updatedAt, name: event.name, description: "",
      startsAt: getField("startsAt"), endsAt: getField("endsAt"), scoreDays: "28" }).toString());
    const savedEvent = parseState(readFileSync(statePath)).events![event.id];
    assert.deepEqual([eventSave.status, savedEvent.scoreDays], [303, 28]);
    proof.diagnostic(`Slack off, standalone admin POST returned ${eventSave.status}. League ${event.id} saved scoreDays=${savedEvent.scoreDays}.`);
    await proof.test("Economy saves and audits a cosmetics flag through the offline bot", async cosmetics => {
      const economy = await (await requestRaw("/admin?tab=economy", { cookie: memberCookie })).text();
      const form = /<form[^>]*action="\/admin\/flags\/submit"[^>]*>[\s\S]*?<\/form>/.exec(economy)?.[0];
      assert.ok(form, "Economy cosmetics form");
      const fields = Object.fromEntries([...form.matchAll(/name="(csrf|requestId|flag)"[^>]*value="([^"]+)"/g)]
        .map(([, name, value]) => [name, value]));
      const result = await requestRaw("/admin/flags/submit", {
        cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded",
      }, "POST", new URLSearchParams({ ...fields, value: "staff", reason: "Staff preview" }).toString());
      const saved = parseState(readFileSync(statePath));
      const audit = saved.auditLog?.filter(entry => entry.action === "setFeatureFlag");
      assert.deepEqual([result.status, result.headers.get("location"), saved.featureFlags?.cosmetics], [303, "/admin?tab=economy", "staff"]);
      assert.deepEqual(audit?.map(entry => "changes" in entry && [entry.adminId, entry.source, entry.reason, entry.changes]),
        [["U123", "site", "Staff preview", [{ field: ["cosmetics"], before: "off", after: "staff" }]]]);
      assert.match(await (await requestRaw("/admin?tab=audit", { cookie: memberCookie })).text(), /Changed feature flag/);
      cosmetics.diagnostic(`Loopback, Slack off, HTTP ${result.status}, cosmetics=${saved.featureFlags?.cosmetics}, audit=${JSON.stringify(audit)}`);
    });
    const path = `/markets/${id}`, player = { cookie: nonmemberCookie };
    const page = await (await requestRaw(path, { cookie: memberCookie })).text();
    const request = /name="kind" value="deleteMarket"\/><input type="hidden" name="request" value="([^"]+)"/.exec(page)?.[1];
    assert.ok(request, "admin Delete form");
    const fields = { kind: "deleteMarket", request, reason: "Remove scratch market",
      csrf: actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1)) };
    const submit = (values: Record<string, string>) => requestRaw(`${path}/manage`, {
      cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded",
    }, "POST", new URLSearchParams(values).toString());
    const preview = await submit(fields);
    const review = await (await requestRaw(path, { cookie: `${memberCookie}; ${preview.headers.getSetCookie()[0].split(";")[0]}` })).text();
    assert.match(review, /Delete this market\? Bets are refunded and it disappears for players\./);
    const confirmation = /name="confirmation" value="([^"]+)"/.exec(review)?.[1];
    assert.ok(confirmation);
    assert.equal((await submit({ ...fields, confirmation, reason: "Changed reason" })).status, 403);
    assert.deepEqual(balances(), before);
    assert.equal((await submit({ ...fields, confirmation })).status, 303);
    assert.deepEqual(balances(), [1000, 1000]);
    const missing = await requestRaw(path, player);
    assert.deepEqual([missing.status, /Market not found/.test(await missing.text())], [404, true]);
    assert.match(await (await requestRaw(path, { cookie: memberCookie })).text(), /Deleted by .*Remove scratch market/);
    for (const route of ["/", "/results", `/events/${event.id}`, "/me", "/players/U456", "/create"])
      assert.doesNotMatch(await (await requestRaw(route, player)).text(), /Scratch deletion market/, route);
    proof.diagnostic(`Loopback listener, Slack off: U123 ${before[0]} to 1000, U456 ${before[1]} to 1000. Player GET ${path} returned ${missing.status} Market not found.`);
    await proof.test("Shop sells frames and keeps previously purchased titles equipped and usable", async () => {
      const me = await (await requestRaw("/me", { cookie: memberCookie })).text();
      assert.match(me, /<button[^>]*>Shop<\/button>/);
      assert.match(await (await requestRaw("/shop", { cookie: memberCookie })).text(), />The Oracle</);
      const csrf = actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1));
      const shop = (fields: Record<string, string>) => requestRaw("/me/shop", {
        cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded",
      }, "POST", new URLSearchParams({ csrf, requestId: randomUUID(), ...fields }).toString());
      const saved = () => parseState(readFileSync(statePath)).players.U123;
      const buy = (itemId: string, expectedPrice: string) => shop({ kind: "shopBuy", itemId, expectedPrice });
      const equip = (itemId: string) => shop({ kind: "equip", slot: "title", itemId });
      const retired = await buy("title-sharp", "200");
      assert.equal(retired.status, 422);
      assert.equal((await retired.json()).text, "Unknown shop item.");
      const purchased = await buy("frame-neon", "500");
      assert.equal(purchased.status, 200);
      assert.deepEqual(await purchased.json(), { kind: "purchased", itemId: "frame-neon", price: 500, balance: 500 });
      assert.deepEqual([saved().owned, saved().balance, saved().equipped?.title], [[ownedTitle, "frame-neon"], 500, ownedTitle]);
      assert.equal((await equip("")).status, 200);
      assert.equal(saved().equipped?.title, undefined);
      assert.equal((await equip(ownedTitle)).status, 200);
      assert.equal(saved().equipped?.title, ownedTitle);
      const unaffordable = await buy("frame-gold", "800");
      assert.equal(unaffordable.status, 422);
      assert.equal((await unaffordable.json()).text, "Insufficient credits.");
      assert.deepEqual([saved().owned, saved().balance], [[ownedTitle, "frame-neon"], 500]);
    });
    await proof.test("Shop counts the due allowance before quoting a 200-credit frame", async () => {
      const cookie = signer.sign(SESSION_COOKIE, { userId: allowanceBuyer }, 43_200).split(";")[0];
      const headers = { cookie, RSC: "1" };
      const initial = await requestRaw("/me", headers);
      const location = initial.headers.get("location");
      const me = initial.status === 307 && location ? await requestRaw(location, headers) : initial;
      assert.equal(me.status, 200);
      const quote = /"action":"\/me\/shop"[^\n]*"frame-bronze","kind":"frame","frame":"bronze","label":"Bronze frame","price":(\d+)[^\n]*"balance":(\d+)/.exec(await me.text());
      assert.ok(quote, "Shop payload includes the Bronze frame price and spendable balance");
      const [, price, balance] = quote;
      assert.equal(parseState(readFileSync(statePath)).players[allowanceBuyer].balance, 150);
      const csrf = actionCsrf(authSecret).token(cookie.slice(SESSION_COOKIE.length + 1));
      const purchase = await requestRaw("/me/shop", { cookie, origin: authOrigin,
        "content-type": "application/x-www-form-urlencoded" }, "POST", new URLSearchParams({
        csrf, requestId: randomUUID(), kind: "shopBuy", itemId: "frame-bronze", expectedPrice: price,
      }).toString());
      assert.equal(purchase.status, 200);
      assert.equal((await purchase.json()).balance, 50);
      assert.equal(Number(balance) - Number(price), 50, "Balance after purchase shown by Shop");
    });
  });

  const key = hkdfSync("sha256", actionSecret, "", "monyo action channel v1", 32);
  let calls = 0;
  const trades: Record<string, unknown>[] = [];
  const revision = 3;
  const balance = 14 * revision;
  const probeReplies = [
    { status: 403, reply: { kind: "refused", text: "<Join>", internal: "private" }, message: /&lt;Join&gt;/ },
    { status: 503, reply: { kind: "outcome-unknown" }, message: /Balance unavailable\./ },
    { status: 200, reply: { kind: "ok", revision, player: null }, message: /No player yet/ },
  ];
  const eventActions: Record<string, unknown>[] = [];
  const throttledMoves = new Map<string, { requestIds: string[]; remaining: number }>();
  const eventId = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2e";
  let resultDms = false;
  const bot = httpServer(async (request, response) => {
    const body = await text(request);
    const signature = createHmac("sha256", Buffer.from(key)).update("v1\nPOST\n/action\n").update(body).digest("hex");
    const action = JSON.parse(body);
    if (["createEvent", "updateEvent", "setMarketEvent"].includes(action.kind)) {
      assert.equal(request.headers["x-action-signature"], signature);
      assert.equal(request.method, "POST");
      assert.match(action.requestId, /^[0-9a-f-]{36}$/);
      const { at, requestId, ...payload } = action;
      assert.ok(Number.isSafeInteger(at));
      const throttle = throttledMoves.get(action.marketId);
      if (throttle) {
        throttle.requestIds.push(requestId);
        if (throttle.remaining-- > 0) {
          return response.writeHead(429, { "Retry-After": "0" }).end('{"kind":"refused","text":"Try again shortly."}');
        }
      }
      eventActions.push(payload);
      if (action.name === "Refuse") return response.writeHead(422).end('{"kind":"refused","text":"Invalid event fields."}');
      return response.end(JSON.stringify(action.kind === "createEvent"
        ? { kind: "eventCreated", eventId, revision: 0 }
        : { kind: "updated", announcementFailed: false, revision: 0 }));
    }
    if (action.kind === "setResultDms") {
      assert.equal(request.headers["x-action-signature"], signature);
      assert.deepEqual([action.actorId, action.enabled], ["U123", !resultDms]);
      resultDms = action.enabled;
      return response.end('{"kind":"updated","revision":0,"announcementFailed":false}');
    }
    if (action.kind === "setResultPush") {
      assert.equal(request.headers["x-action-signature"], signature);
      assert.deepEqual([action.actorId, action.endpoint, action.keys], ["U123", null, null]);
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      state.players.U123.notifications.resultPush = [];
      writeFileSync(statePath, JSON.stringify(state));
      return response.end('{"kind":"updated","revision":0,"announcementFailed":false}');
    }
    if (action.kind === "shopBuy") {
      assert.ok(request.headers["x-action-signature"] === signature);
      assert.deepEqual([action.actorId, action.itemId, action.expectedPrice], ["U123", "retired-title", 75]);
      return response.writeHead(422).end('{"kind":"refused","text":"Unknown shop item."}');
    }
    if (action.kind === "create") {
      assert.ok(request.headers["x-action-signature"] === signature);
      if (action.legs) return response.writeHead(422).end('{"kind":"refused","text":"Review the legs."}');
      assert.deepEqual(action.condition, { marketId, outcome: "YES" });
      return response.writeHead(422).end('{"kind":"refused","text":"Decided by must be at or after the condition market\'s decision time."}');
    }
    if (action.kind === "quote" || action.kind === "confirm") {
      trades.push(action);
      return response.end(JSON.stringify({ kind: "quoted", revision, quote: { id: "quote-1", actorId: action.actorId,
        marketId: action.marketId, trade: "buy", side: "NO", amount: 50, shares: 66, credits: 50, expiresAt: authTime + 60_000 } }));
    }
    assert.deepEqual(Object.keys(action).sort(), ["actorId", "at", "kind", "requestId"]);
    assert.match(action.requestId, /^[0-9a-f-]{36}$/);
    assert.ok(request.headers["x-action-signature"] === signature, "fixture action signature");
    assert.deepEqual([request.method, request.url, action.kind, action.actorId], ["POST", "/action", "balance", "U123"]);
    if (++calls === 2) return response.writeHead(429, { "Retry-After": "17" }).end('{"kind":"refused","text":"Try again shortly."}');
    const fixture = probeReplies[calls - 3];
    if (fixture) return response.writeHead(fixture.status).end(JSON.stringify(fixture.reply));
    response.end(JSON.stringify({ kind: "ok", revision, player: { balance } }));
  }).listen(0, host);
  context.after(() => { bot.close(); });
  await once(bot, "listening");
  const actionPort = (bot.address() as typeof address).port;
  const actionEnv = { ACTION_PORT: String(actionPort), ACTION_HOST: host, ACTION_SECRET: actionSecret };
  const enabled = await startServer(actionEnv);
  await context.test("Events is staff-only and signs Eastern event details and market changes", async eventsCase => {
    eventsCase.after(() => { writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    writeDirectory("C123", authTime, ["U123", "U456", "UMOD"]);
    const tab = "/admin?tab=events";
    const route = "/admin/events/submit";
    const moderatorCookie = signer.sign(SESSION_COOKIE, { userId: "UMOD" }, 43_200).split(";")[0];
    const description = "🏆".repeat(140) + "é".repeat(140);
    const details = { kind: "event", name: "Spring event", description, startsAt: "2027-03-14T01:30", endsAt: "2027-03-14T03:30" };
    const payload = { eventKind: "event", name: details.name, description,
      startsAt: Date.parse("2027-03-14T06:30:00Z"), endsAt: Date.parse("2027-03-14T07:30:00Z") };
    const updatedAt = new Date(authTime).toISOString();
    const event = { id: eventId, kind: "event", name: details.name, description, updatedAt, createdAt: updatedAt,
      createdBy: "UMOD", startsAt: new Date(payload.startsAt).toISOString(), endsAt: new Date(payload.endsAt).toISOString() };
    const auditLog = (["createEvent", "updateEvent", "setMarketEvent"] as const).map(action => ({
      at: updatedAt, adminId: "UMOD", action, source: "site", subject: action === "setMarketEvent" ? marketId : eventId,
      changes: action === "setMarketEvent" ? [{ field: ["eventId"], before: null, after: eventId }]
        : [{ field: ["startsAt"], before: null, after: event.startsAt }, { field: ["endsAt"], before: null, after: event.endsAt }],
    }));
    const saveState = (attached: boolean) => writeFileSync(statePath, JSON.stringify({ ...marketSnapshot,
      admins: ["U123"], moderators: ["UMOD"], events: { [eventId]: event },
      markets: { [marketId]: { ...market, ...(attached && { eventId }) } }, auditLog }));
    saveState(false);
    const submit = (values: Record<string, string> = {}, cookie = moderatorCookie, extra: Record<string, string> = {}) => {
      const csrf = actionCsrf(authSecret).token(cookie.slice(SESSION_COOKIE.length + 1));
      return requestRaw(route, { cookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded", ...extra },
        "POST", new URLSearchParams({ csrf, request: randomUUID(), ...details, ...values }).toString());
    };
    const nonStaff = await requestRaw(tab, { cookie: nonmemberCookie });
    assert.equal(nonStaff.status, 404);
    assert.doesNotMatch(await nonStaff.text(), /tab=events/);
    assert.equal((await submit({}, nonmemberCookie)).status, 403);
    assert.equal((await submit({}, "")).status, 401);
    assert.equal((await submit({ csrf: "wrong" })).status, 403);
    assert.equal((await submit({}, moderatorCookie, { host: "wrong.example" })).status, 400);
    assert.equal((await submit({}, moderatorCookie, { origin: "https://wrong.example" })).status, 403);
    const get = await requestRaw(route, { cookie: moderatorCookie });
    assert.deepEqual([get.status, get.headers.get("allow")], [405, "POST"]);
    const model = await (await requestRaw(tab + "&new=league", { cookie: moderatorCookie })).text();
    checkHtml(tab, parse(model));
    assert.ok(/<input(?=[^>]*id="event-kind-league")(?=[^>]*checked="")[^>]*>/.test(model),
      "The server checks the League radio");
    assert.match(await (await requestRaw(tab, { cookie: memberCookie })).text(), /aria-current="page">Events/);
    assert.equal((await submit({ startsAt: "2027-03-14T02:30" })).status, 303);
    await submit({ kind: "league", eventId, updatedAt, [`market-${marketId}`]: "none" });
    assert.equal(eventActions.length, 0);
    const created = await submit();
    assert.deepEqual([created.status, created.headers.get("location")], [303, tab + "&edit=" + eventId + "#event-editor"]);
    await submit({ eventId, updatedAt, name: "Renamed", [`market-${marketId}`]: "none" });
    saveState(true);
    await submit({ eventId, updatedAt, [`member-${marketId}`]: "on" });
    assert.deepEqual(eventActions, [
      { kind: "createEvent", actorId: "UMOD", ...payload },
      { kind: "updateEvent", actorId: "UMOD", ...payload, eventId, name: "Renamed" },
      { kind: "setMarketEvent", actorId: "UMOD", eventId, marketId },
      { kind: "setMarketEvent", actorId: "UMOD", eventId: null, marketId },
    ]);
    const refused = await submit({ name: "Refuse" });
    const cookie = moderatorCookie + "; " + refused.headers.getSetCookie()[0].split(";")[0];
    assert.match(await (await requestRaw(tab, { cookie })).text(), /role="status"[^>]*>Invalid event fields\./);
    const audit = await (await requestRaw("/admin?tab=audit", { cookie: moderatorCookie })).text();
    assert.match(audit, /Created event or league[\s\S]*Spring event/);
    assert.match(audit, /Edited event or league[\s\S]*Spring event/);
    assert.match(audit, /Moved market[\s\S]*Event or league[^<]*Spring event/);
    assert.match(audit, /1:30 AM ET[\s\S]*3:30 AM ET/);

    await eventsCase.test("event descriptions fold line breaks before signing", async () => {
      await submit({ description: " First line  \r\n  Second line " });
      assert.deepEqual(eventActions.at(-1), { kind: "createEvent", actorId: "UMOD", ...payload, description: "First line Second line" });
    });

    await eventsCase.test("market batches retry a 429 and report progress when retries run out", async () => {
      const marketIds = [marketId, randomUUID(), randomUUID()];
      const markets = Object.fromEntries(marketIds.map(id => [id, { ...market, id }]));
      const reset = () => writeFileSync(statePath, JSON.stringify({ ...marketSnapshot,
        admins: ["U123"], moderators: ["UMOD"], events: { [eventId]: event }, markets }));
      const move = () => submit({ eventId, updatedAt, ...Object.fromEntries(marketIds.map(id => [`market-${id}`, "none"])) });
      reset();
      const throttled = { requestIds: [], remaining: 1 };
      throttledMoves.set(marketIds[1], throttled);
      await move();
      assert.equal(throttled.requestIds.length, 2);
      assert.equal(new Set(throttled.requestIds).size, 1);
      assert.deepEqual(eventActions.slice(-3).map(action => action.marketId), marketIds);
      reset();
      const stopped = { requestIds: [], remaining: Infinity };
      throttledMoves.set(marketIds[1], stopped);
      const partial = await move();
      assert.equal(stopped.requestIds.length, 4);
      assert.equal(new Set(stopped.requestIds).size, 1);
      const noticeCookie = moderatorCookie + "; " + partial.headers.getSetCookie()[0].split(";")[0];
      assert.match(await (await requestRaw(tab, { cookie: noticeCookie })).text(), /1 market move saved\. Try again shortly\./);
    });
  });
  await context.test("Players create plain events and edit only their own", async playerCase => {
    playerCase.after(() => { writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    writeDirectory("C123", authTime, ["U123", "U456", "UMOD"]);
    const playerCookie = nonmemberCookie;
    const savedAt = new Date(authTime).toISOString();
    const otherId = randomUUID();
    const owned = { id: eventId, kind: "event", name: "Game night", description: "", createdBy: "U456", createdAt: savedAt,
      updatedAt: savedAt, startsAt: "2027-03-14T06:30:00.000Z", endsAt: "2027-03-14T07:30:00.000Z" };
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, events: { [eventId]: owned, [otherId]: { ...owned, id: otherId, createdBy: "UMOD" } } }));
    const csrf = actionCsrf(authSecret).token(playerCookie.slice(SESSION_COOKIE.length + 1));
    const details = { kind: "event", name: "Game night", description: "", startsAt: "2027-03-14T01:30", endsAt: "2027-03-14T03:30" };
    const submit = (values: Record<string, string> = {}) => requestRaw("/events/submit", { cookie: playerCookie, origin: authOrigin,
      "content-type": "application/x-www-form-urlencoded" }, "POST", new URLSearchParams({ csrf, request: randomUUID(), ...details, ...values }).toString());
    const form = await requestRaw("/events/new", { cookie: playerCookie });
    const html = await form.text();
    assert.equal(form.status, 200);
    checkHtml("/events/new", parse(html));
    assert.match(html, /action="\/events\/submit"/);
    assert.match(html, /href="\/events\/new"[^>]*>\+ New event/);
    assert.doesNotMatch(html, /id="event-kind-league"|name="scoreDays"/);
    const created = await submit();
    assert.deepEqual([created.status, created.headers.get("location")], [303, `/events/${eventId}`]);
    const flash = created.headers.getSetCookie()[0];
    assert.match(flash, new RegExp(`Path=/events/${eventId}(;|$)`));
    const flashCookie = playerCookie + "; " + flash.split(";")[0];
    assert.match(await (await requestRaw(`/events/${eventId}`, { cookie: flashCookie })).text(), /role="status"/);
    assert.doesNotMatch(await (await requestRaw("/events/new", { cookie: flashCookie })).text(), /role="status"/);
    assert.match(created.headers.getSetCookie()[1] ?? "", /Max-Age=0.*Path=\/events\/new(;|$)|Path=\/events\/new;.*Max-Age=0/);
    const fields = { eventKind: "event", name: "Game night", description: "", startsAt: Date.parse(owned.startsAt), endsAt: Date.parse(owned.endsAt) };
    assert.deepEqual(eventActions.at(-1), { kind: "createEvent", actorId: "U456", ...fields });
    assert.equal((await requestRaw(`/events/${eventId}%2Fedit`, { cookie: playerCookie })).status, 404);
    const sent = eventActions.length;
    assert.equal((await submit({ kind: "league" })).status, 400);
    assert.equal((await submit({ eventId: otherId, updatedAt: savedAt })).status, 404);
    assert.equal((await requestRaw(`/events/${otherId}/edit`, { cookie: playerCookie })).status, 404);
    assert.equal(eventActions.length, sent);
    assert.match(await (await requestRaw(`/events/${eventId}`, { cookie: playerCookie })).text(), new RegExp(`href="/events/${eventId}/edit"`));
    assert.doesNotMatch(await (await requestRaw(`/events/${otherId}`, { cookie: playerCookie })).text(), /\/edit"/);
    assert.equal((await requestRaw(`/events/${eventId}/edit`, { cookie: playerCookie })).status, 200);
    const edited = await submit({ eventId, updatedAt: savedAt, name: "Poker night" });
    assert.equal(edited.headers.get("location"), `/events/${eventId}`);
    assert.deepEqual(eventActions.at(-1), { kind: "updateEvent", actorId: "U456", eventId, ...fields, name: "Poker night" });
  });
  await context.test("Me hides Device notifications without a VAPID public key", async () => {
    const page = await (await requestRaw("/me", { cookie: memberCookie })).text();
    assert.match(page, /<button type="button" aria-label="Settings"[^>]*>[^]*<dialog[^]*Result DMs[^]*<\/dialog>/);
    writeDirectory("C123", authTime, ["U123", "U456"]);
    for (const path of ["/players/U123", "/players/U456"]) {
      const profile = await requestRaw(path, { cookie: memberCookie });
      assert.equal(profile.status, 200, path);
      assert.doesNotMatch(await profile.text(), /aria-label="Settings"|Result DMs/, path);
    }
    writeDirectory();
    assert.doesNotMatch(page, /Device notifications|phone-notifications-label/);
    for (const method of ["GET", "TRACE"]) {
      const refused = await requestRaw("/me/push", { cookie: memberCookie }, method);
      assert.deepEqual([refused.status, refused.headers.get("allow"), refused.headers.get("x-robots-tag")], [405, "POST", "noindex"]);
      assert.equal((await requestRaw("/me/push", {}, method)).status, 401);
    }
  });
  await context.test("Me signs Result DMs actions and lets former members opt out", async test => {
    test.after(() => { writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    const page = await (await requestRaw("/me", { cookie: memberCookie })).text();
    assert.match(page, /role="switch" aria-checked="false"[^>]*value="on"/);
    checkHtml("/me Result DMs", parse(page));
    const csrf = actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1));
    const submit = (enabled: string, cookie = memberCookie) => requestRaw("/me/notifications", { cookie, origin: authOrigin,
      "content-type": "application/x-www-form-urlencoded" }, "POST", new URLSearchParams({ csrf, requestId: randomUUID(), enabled }).toString());
    assert.equal((await submit("on")).headers.get("location"), "/me");
    writeFileSync(statePath, JSON.stringify({ ...emptyState(), players: { U123: { balance: 1000, allowancePeriodStart: 0,
      bankruptcyCount: 0, bankruptcyMonth: null, notifications: { resultDms: true, resultPush: [{
        endpoint: "https://fcm.googleapis.com/wp/fixture",
        keys: { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url"), auth: Buffer.alloc(16).toString("base64url") },
      }] } } } }));
    writeDirectory("C123", authTime, []);
    const limited = await requestRaw("/me", { cookie: memberCookie });
    assert.equal(limited.status, 403);
    const limitedPage = await limited.text();
    assert.match(limitedPage, /name="enabled" value="off">Turn off Result DMs/);
    assert.match(limitedPage, /action="\/me\/push"[\s\S]*Turn off device notifications everywhere/);
    const stopPush = await requestRaw("/me/push", { cookie: memberCookie, origin: authOrigin,
      "content-type": "application/x-www-form-urlencoded" }, "POST", new URLSearchParams({ csrf, requestId: randomUUID(), enabled: "off" }).toString());
    assert.deepEqual([stopPush.status, stopPush.headers.get("location")], [303, "/me"]);
    assert.doesNotMatch(await (await requestRaw("/me", { cookie: memberCookie })).text(), /Turn off device notifications/);
    assert.equal((await submit("off", "")).status, 401);
    assert.equal((await submit("on")).status, 403);
    assert.equal((await submit("off")).headers.get("location"), "/me");
    assert.equal(resultDms, false);
  });
  await context.test("Shop navigation and page follow cosmetics access", async shopCase => {
    shopCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const headers = { cookie: memberCookie, accept: "text/html" };
    const shopLink = /<a[^>]* href="\/shop"[^>]*>/g;
    const landing = async () => (await requestRaw("/", headers)).text();
    assert.doesNotMatch(await landing(), shopLink);
    for (const cookie of ["", memberCookie]) {
      const denied = await requestRaw("/shop", { ...headers, cookie });
      assert.equal(denied.status, 404);
      assert.match(await denied.text(), /<h1>Page not found<\/h1>/);
    }
    writeFileSync(statePath, JSON.stringify({ ...emptyState(), featureFlags: { cosmetics: "everyone" } }));
    assert.equal([...(await landing()).matchAll(shopLink)].length, 2);
    const allowed = await requestRaw("/shop", headers);
    assert.equal(allowed.status, 200);
    const body = await allowed.text();
    assert.equal([...body.matchAll(shopLink)].filter(([link]) => link.includes('aria-current="page"')).length, 2);
    assert.match(body, /Profile shop<\/h1>/);
    assert.doesNotMatch(body, /shop-catalog-title|Browse titles/);
  });
  await context.test("Me hides Shop with cosmetics off and its route checks the session and flag", async shopCase => {
    shopCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    assert.doesNotMatch(await (await requestRaw("/me", { cookie: memberCookie })).text(), /<button[^>]*>Shop<\/button>/);
    const fields = new URLSearchParams({ csrf: actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1)),
      requestId: "6e258f57-8cb0-46ef-a16d-fdd45a55ed2e", kind: "shopBuy", itemId: "retired-title", expectedPrice: "75" });
    const headers = { origin: authOrigin, "content-type": "application/x-www-form-urlencoded" };
    assert.equal((await requestRaw("/me/shop", headers, "POST", fields.toString())).status, 401);
    const submit = () => requestRaw("/me/shop", { ...headers, cookie: memberCookie }, "POST", fields.toString());
    const blocked = await submit();
    assert.deepEqual([blocked.status, await blocked.text()], [403, "Shop unavailable."]);
    writeFileSync(statePath, JSON.stringify({ ...emptyState(), featureFlags: { cosmetics: "everyone" } }));
    const result = await submit();
    assert.equal(result.status, 422);
    assert.equal((await result.json()).text, "Unknown shop item.");
  });
  await context.test("new patch notes render for players who dismissed the previous entry", async notesCase => {
    notesCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const snapshot = emptyState();
    assert.doesNotMatch(await (await requestRaw("/", { cookie: memberCookie })).text(), /<dialog[^>]*>/);
    snapshot.players.U123 = { balance: 1000, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null };
    writeFileSync(statePath, JSON.stringify(snapshot));
    assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /<dialog[^>]*>/);
    snapshot.players.U123.notesSeen = patchNotes[1]!.id;
    writeFileSync(statePath, JSON.stringify(snapshot));
    assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), new RegExp(`<dialog[^>]*>[\\s\\S]*?<time datetime="${patchNotes[0].date}"`, "i"));
  });
  await context.test("patch notes enforce authentication and the original method", async () => {
    const path = "/me/patch-notes";
    const guest = await requestRaw(path, { cookie: "" }, "OPTIONS");
    assert.equal(guest.status, 401);
    assert.equal(guest.headers.get("x-robots-tag"), "noindex");
    for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"]) {
      const response = await requestRaw(path, { cookie: memberCookie }, method);
      assert.deepEqual([response.status, response.headers.get("allow")], [405, "POST"], method);
    }
  });
  writeFileSync(statePath, JSON.stringify(emptyState()));
  assert.match(await (await requestRaw("/", { cookie: memberCookie })).text(), /class="board-empty [^"]*">No markets/);
  const createPage = await requestRaw("/create", { cookie: memberCookie });
  assert.equal(createPage.status, 200);
  const createHtml = await createPage.text();
  assert.match(createHtml, /action="\/create\/submit"/);
  assert.match(createHtml, /Close betting when the event happens, not after\./);
  checkHtml("/create", parse(createHtml));

  await context.test("Create preselects a live event and Parlay from the URL, ignoring unavailable events", async pickerCase => {
    pickerCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const leagueId = randomUUID();
    const endedId = randomUUID();
    const leagueMarketId = randomUUID();
    const startsAt = new Date(authTime - 60_000).toISOString();
    const event = { id: eventId, kind: "event", name: "Holiday party", description: "Everything about the holiday party.",
      createdAt: startsAt, updatedAt: startsAt, startsAt, endsAt: closeAt, createdBy: "U123" };
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, events: { [eventId]: event,
      [leagueId]: { ...event, id: leagueId, kind: "league", name: "Season" },
      [endedId]: { ...event, id: endedId, name: "Ended", endsAt: new Date(authTime).toISOString() },
    }, markets: {
      [leagueMarketId]: { ...market, id: leagueMarketId, eventId: leagueId, question: "Will planning finish early?" },
      [marketId]: { ...market, eventId, question: "Will the DJ play this song?" },
    } }));
    const form = async (query: string) => (await requestRaw(`/create?${query}`, { cookie: memberCookie })).text();
    const live = await form(`event=${eventId}&parlay=1`);
    assert.match(live, new RegExp(`<option value="${eventId}" selected="">Holiday party`));
    assert.doesNotMatch(live, new RegExp(`<option value="${leagueId}"`));
    assert.match(live, /Everything about the holiday party\.<\/p><label[^>]*>Question/);
    assert.match(live, /<input[^>]*type="checkbox"[^>]*checked=""/);
    assert.match(live, /Holiday party markets.*aria-label="YES for Will the DJ play this song\?, \d+%".*<details[^>]*><summary[^>]*>Other open markets.*Will planning finish early\?/);
    for (const id of [randomUUID(), endedId, leagueId]) {
      const ignored = await form(`event=${id}`);
      assert.match(ignored, /<option value="" selected="">No event/);
      assert.doesNotMatch(ignored, new RegExp(`<option value="${id}"`));
    }
    await pickerCase.test("fresh event and parlay links ignore the refusal draft", async () => {
      const request = /name="request" value="([^"]+)"/.exec(await form(`event=${eventId}`))![1];
      const fields = new URLSearchParams({ csrf: actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1)),
        request, eventId, question: "Original draft question?", criteria: "Check the recording.", marketKind: "binary",
        choices: "", close: "2026-12-19T17:00", decide: "2026-12-20T17:00", conditionPair: `${marketId}:YES` });
      const refused = await requestRaw("/create/submit", { cookie: memberCookie, origin: authOrigin,
        "content-type": "application/x-www-form-urlencoded" }, "POST", fields.toString());
      assert.deepEqual([refused.status, refused.headers.get("location")], [303, "/create"]);
      const cookie = `${memberCookie}; ${refused.headers.getSetCookie()[0].split(";")[0]}`;
      const page = async (query = "") => (await requestRaw(`/create${query}`, { cookie })).text();
      assert.match(await page(), /value="Original draft question\?"/);
      for (const [query, selected, parlay] of [[`?event=${leagueId}&parlay=1`, "", true],
        [`?event=${leagueId}`, "", false], ["?parlay=1", "", true]] as const) {
        const fresh = await page(query);
        assert.match(fresh, new RegExp(`<option value="${selected}" selected="">`));
        assert.equal(fresh.includes('name="legs"'), parlay);
        assert.doesNotMatch(fresh, /Original draft question\?/);
      }
    });
  });

  await context.test("a closed condition in a restored draft must be replaced or cleared", async draftCase => {
    draftCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const create = "/create";
    const writeParent = (earlyClosed: boolean) => writeFileSync(statePath,
      JSON.stringify({ ...marketSnapshot, markets: { [marketId]: { ...market, earlyClosed,
        decideAt: "2026-12-22T22:00:00.000Z", excludedIds: ["U123", "U789"] } } }));
    writeParent(false);
    const form = await (await requestRaw(create, { cookie: memberCookie })).text();
    const request = /name="request" value="([^"]+)"/.exec(form)?.[1];
    const conditionPair = `${marketId}:YES`;
    assert.ok(request);
    assert.match(form, new RegExp(`<option value="${conditionPair}">`));
    const fields = new URLSearchParams({ csrf: actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1)),
      request, question: "Will the crowd sing along?", criteria: "Check the recording", marketKind: "binary",
      choices: "", close: "2026-12-19T17:00", decide: "2026-12-20T17:00", conditionPair, "exclude-U789": "on" });
    const refused = await requestRaw(`${create}/submit`, { cookie: memberCookie, origin: authOrigin,
      "content-type": "application/x-www-form-urlencoded" }, "POST", fields.toString());
    assert.equal(refused.status, 303);
    const draftCookie = refused.headers.getSetCookie()[0].split(";")[0];
    assert.match(await (await requestRaw(create, { cookie: `${memberCookie}; ${draftCookie}` })).text(),
      /Can’t bet<\/dt><dd[^>]*><a[^>]*href="\/players\/U789"[^>]*>[^<]+<\/a>, <a[^>]*href="\/players\/U123"[^>]*>[^<]+<\/a><\/dd>/);
    writeParent(true);
    const restored = await (await requestRaw(create, { cookie: `${memberCookie}; ${draftCookie}` })).text();
    assert.match(restored, /<select[^>]*name="conditionPair"[^>]*required|<select[^>]*required[^>]*name="conditionPair"/);
    assert.match(restored, /<option[^>]*disabled[^>]*selected[^>]*>[^<]*Unavailable/);
    assert.match(restored, /<option value="none">No condition<\/option>/);
    assert.doesNotMatch(restored, new RegExp(`<option value="${conditionPair}">`));
  });

  await context.test("parlay drafts flag stale legs individually and settling a leg previews the payout", async parlayCase => {
    parlayCase.after(() => writeFileSync(statePath, JSON.stringify(emptyState())));
    const secondId = randomUUID();
    const parlayId = randomUUID();
    const legs = [{ marketId, outcome: "NO" }, { marketId: secondId, outcome: "Train" }];
    const first = { ...market, creatorId: "U789", liquidity: 1000, positions: {}, outstanding: { YES: 1099, NO: 0 } };
    const second: Market = { ...first, id: secondId, question: "How will the shipment arrive?", kind: "choice", choices: ["Train", "Truck"],
      outstanding: { Train: 1099, Truck: 0 } };
    const parlay: Market = { ...first, id: parlayId, question: "Will both picks hit?", legs };
    const save = (firstLeg: Market, secondLeg: Market, stored = parlay) => writeFileSync(statePath, JSON.stringify({
      ...marketSnapshot, admins: ["U123"], markets: { [marketId]: firstLeg, [secondId]: secondLeg, [parlayId]: stored },
    }));
    const page = async (path: string, cookie = memberCookie) => (await requestRaw(path, { cookie })).text();
    const submit = (path: string, fields: Record<string, string>) => requestRaw(path, {
      cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded",
    }, "POST", new URLSearchParams({ ...fields, csrf: actionCsrf(authSecret).token(memberCookie.slice(SESSION_COOKIE.length + 1)) }).toString());
    save(first, second);
    const create = await page("/create");
    const request = /name="request" value="([^"]+)"/.exec(create)?.[1];
    assert.ok(request);
    const refused = await submit("/create/submit", { request, question: parlay.question, criteria: parlay.criteria,
      marketKind: "binary", choices: "", close: "2026-12-19T17:00", decide: "2026-12-20T17:00", legs: JSON.stringify(legs) });
    assert.equal(refused.status, 303);
    const draftCookie = `${memberCookie}; ${refused.headers.getSetCookie()[0].split(";")[0]}`;
    const priced = await page("/create", draftCookie);
    assert.match(priced, /≈ .*19.*% YES/);
    assert.match(priced, /Pays up to .*5\.34.*x/);
    save({ ...first, earlyClosed: true }, second);
    const draft = await page("/create", draftCookie);
    assert.doesNotMatch(draft, />Opening odds</);
    assert.match(draft, /Unavailable · .* · NO/);
    assert.match(draft, /aria-pressed="true" aria-label="Train for How will the shipment arrive\?/);
    assert.equal((draft.match(/>Unavailable · /g) ?? []).length, 1);

    const closed = { ...first, earlyClosed: true };
    const hit: Market = { ...second, settlement: { status: "resolved", winner: "Train" } };
    save(closed, hit);
    const marketHtml = await page(`/markets/${parlayId}`);
    assert.match(marketHtml, /Settles from its legs[\s\S]*?NO<\/strong><span class="min-w-0"><a[^>]*>[^<]+<\/a> · <span[^>]*>pending[\s\S]*?Train<\/strong><span class="min-w-0"><a[^>]*>How will the shipment arrive\?<\/a> · <span[^>]*>hit/);
    assert.doesNotMatch(marketHtml, /calls it YES or NO/);
    const preview = await submit(`${marketPath}/manage`, { request: randomUUID(), kind: "resolve", winner: "NO" });
    assert.equal(preview.status, 303);
    const previewCookie = `${memberCookie}; ${preview.headers.getSetCookie()[0].split(";")[0]}`;
    assert.match(await page(marketPath, previewCookie), /Affected parlays[\s\S]*?Will both picks hit\?<\/a><strong[^>]*>Will pay YES/);
    const paid: Market = { ...parlay, settlement: { status: "resolved", winner: "YES" } };
    save(closed, hit, paid);
    assert.doesNotMatch(await page(marketPath, previewCookie), /Will pay YES/);
    save({ ...first, settlement: { status: "resolved", winner: "NO" } }, hit, paid);
    assert.match(await page("/admin?tab=markets"), /Affected parlays[\s\S]*?Will both picks hit\?<\/a><strong[^>]*>Payouts will be taken back/);
    const voidPreview = await submit(`${marketPath}/manage`, { request: randomUUID(), kind: "void" });
    assert.equal(voidPreview.status, 303);
    const voidCookie = `${memberCookie}; ${voidPreview.headers.getSetCookie()[0].split(";")[0]}`;
    assert.match(await page(marketPath, voidCookie), /Will be voided · Payouts will be taken back/);
    save({ ...first, settlement: { status: "voided" } }, hit, { ...parlay, settlement: { status: "voided" } });
    assert.match(await page("/admin?tab=markets"), /Will both picks hit\?<\/a> · (?:<!-- -->)?Auto-voided/);

    const settledAt = new Date(authTime).toISOString();
    const economy = () => page("/admin?tab=economy");
    const positions = { U123: { shares: { YES: 120, NO: 0 }, netCredits: 90 }, U789: { shares: { YES: 0, NO: 20 }, netCredits: -15 } };
    save({ ...closed, settlement: { status: "resolved", winner: "NO" } }, hit, { ...paid, positions, settlement: { status: "resolved", winner: "YES", settledAt } });
    assert.match(await economy(), /Parlay minting · 1 settled<\/th><td[^>]*><\/td><td[^>]*><\/td><td[^>]*>75<\/td>/);
    save(closed, hit, { ...parlay, positions: { ...positions, U123: { ...positions.U123, netCredits: -30 } } });
    assert.match(await economy(), /Parlay minting · 0 settled<\/th><td[^>]*><\/td><td[^>]*><\/td><td[^>]*>0<\/td>/);
  });

  await context.test("console Resolve and Void links open the market management panel", async linkCase => {
    linkCase.after(() => { writeDirectory(); writeFileSync(statePath, JSON.stringify(emptyState())); });
    writeDirectory("C123", authTime, ["U123", "U789"]);
    const moderatorCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    const alternateId = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2e";
    const flaggedAt = new Date(authTime - 60_000).toISOString();
    const boughtAt = new Date(authTime - 120_000).toISOString();
    const writeMarket = (creatorId: string) => writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, admins: ["U123"], moderators: ["U789"],
      markets: { [marketId]: { ...market, creatorId, earlyClosed: true, createdAt: boughtAt,
        note: { text: "One outage so far", at: boughtAt } }, [alternateId]: { ...market, id: alternateId } },
      flags: [{ id: "flag-1", marketId, sellerId: "U789", side: "YES", loss: 275, at: flaggedAt, boughtAt, counterparties: [] }] }));
    writeMarket("U456");
    const admin = await requestRaw("/admin", { cookie: memberCookie });
    assert.equal(admin.status, 200);
    const markup = await admin.text();
    for (const label of ["Resolve", "Void"]) {
      assert.ok(new RegExp(`<a[^>]+href="${marketPath}\\?manage=1#manage-market"[^>]*>${label}</a>`).test(markup), label);
    }
    const detail = await requestRaw(`${marketPath}?manage=1`, { cookie: memberCookie });
    const detailHtml = await detail.text();
    assert.match(detailHtml, /<details[^>]*id="manage-market"[^>]*open/);
    assert.match(detailHtml, /One outage so far[\s\S]*Updated <time dateTime="[^"]+">[^<]+ ET<\/time>/);
    assert.match(detailHtml, /name="kind" value="setMarketNote"[\s\S]*name="text"[^>]*value="One outage so far"/);
    assert.match(detailHtml, /<input[^>]*name="end"[^>]*value="2026-12-01T06:59"/);
    const moderator = await requestRaw(`/admin?edit=${marketId}`, { cookie: moderatorCookie });
    assert.equal(moderator.status, 200);
    const moderatorMarkup = await moderator.text();
    const moderatorEconomy = await (await requestRaw("/admin?tab=economy", { cookie: moderatorCookie })).text();
    assert.match(moderatorEconomy, /Possible teaming[\s\S]*275[\s\S]*Undo trades in this window/);
    for (const label of ["Close betting", "Resolve", "Void"]) assert.match(moderatorMarkup, new RegExp(`>${label}</a>`));
    assert.doesNotMatch(moderatorMarkup, /id="market-editor"|>Edit<|>Reopen</);
    const playerPath = "/admin/players/U123";
    assert.equal((await requestRaw(playerPath, { cookie: moderatorCookie })).status, 403);
    const payload = new URLSearchParams({ kind: "adjustBalance", direction: "grant", amount: "10", reason: "Correction",
      csrf: actionCsrf(config.secret).token(moderatorCookie.slice(SESSION_COOKIE.length + 1)) }).toString();
    assert.equal((await requestRaw(playerPath + "/submit", { cookie: moderatorCookie, origin: authOrigin,
      "content-type": "application/x-www-form-urlencoded" }, "POST", payload)).status, 403);
    writeMarket("U123");
    assert.doesNotMatch(await (await requestRaw("/admin", { cookie: memberCookie })).text(), />(Resolve|Void)<\/a>/);
  });

  const form = await requestRaw(probe, { cookie: memberCookie });
  const html = await form.text();
  assert.equal(form.status, 200);
  assert.match(html, /<link rel="stylesheet" href="\/plain\.css">/);
  assert.doesNotMatch(html, /<(?:style|script)\b|\sstyle=/);
  const csrf = /name="csrf" value="([\da-f]{64})"/.exec(html)?.[1];
  assert.ok(csrf && html.includes('<!doctype html>') && html.includes(`<form method="post" action="${probe}">`));
  for (const [name, value] of Object.entries({
    "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000",
    "referrer-policy": "same-origin", "x-robots-tag": "noindex", "cache-control": "private, no-store",
  })) assert.equal(form.headers.get(name), value, name);
  const body = `csrf=${csrf}`;
  const formHeaders = { cookie: memberCookie, origin: authOrigin, "content-type": "application/x-www-form-urlencoded" };
  for (const [method, target, requestHeaders, requestBody, status] of [
    ["GET", "http://authority.example" + probe, { cookie: memberCookie }, undefined, 400],
    ["GET", probe + "?check=yes#fragment", { cookie: memberCookie }, undefined, 400],
    ["POST", probe + "?check=yes#fragment", formHeaders, body, 400],
    ["GET", "/api" + probe, undefined, undefined, 401],
  ] as const) {
    const nextResponse = await requestRaw(target, requestHeaders, method, requestBody);
    assert.equal(nextResponse.status, status, `${method} ${target}`);
  }
  const post = (value = body, headers = {}) => requestRaw(probe, { ...formHeaders, ...headers }, "POST", value);
  const olderSession = signedCookies(authSecret, () => authTime - 1000)
    .sign(SESSION_COOKIE, { userId: "U123" }, 43_200).split(";")[0];
  const olderForm = await requestRaw(probe, { cookie: olderSession });
  assert.equal(olderForm.status, 200);
  const otherToken = /name="csrf" value="([\da-f]{64})"/.exec(await olderForm.text())?.[1];
  assert.ok(otherToken);
  assert.notEqual(otherToken, csrf, "rendered CSRF tokens differ between sessions of the same user");
  assert.equal((await post(`csrf=${otherToken}`)).status, 403, "CSRF token belongs to a different session");
  const { origin: _origin, ...withoutOrigin } = formHeaders;
  assert.equal((await requestRaw(probe, withoutOrigin, "POST", body)).status, 403);
  assert.equal((await requestRaw(probe + "?x=%FF", { cookie: memberCookie })).status, 400);
  assert.equal((await requestRaw("/api" + probe, { cookie: memberCookie })).status, 404);
  for (const [expected, value, overrides, close] of [
    [403, body, { origin: "" }, true], [403, body, { origin: "https://wrong.example" }, true],
    [403, body, { "sec-fetch-site": "same-site" }, true], [415, body, { "content-type": "text/plain", "content-length": "4096" }, true],
    [413, body, { "content-length": "4096" }, true], [400, "csrf=%FF", {}, true], [400, `${body}&${body}`, {}, true],
    [403, "csrf=bad", {}, false], [400, `${body}&actorId=U456`, {}, false],
    [401, body, { cookie: "" }, false],
    [403, `csrf=${actionCsrf(config.secret).token(nonmemberCookie.slice(SESSION_COOKIE.length + 1))}`, { cookie: nonmemberCookie }, false],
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
  const flash = sent.headers.getSetCookie()[0].split(";")[0];
  const withFlash = { cookie: `${memberCookie}; ${flash}` };
  const background = await requestRaw(location.pathname, { ...withFlash, "sec-purpose": "prefetch" });
  assert.deepEqual(background.headers.getSetCookie(), []);
  assert.doesNotMatch(await background.text(), /Balance:/);
  const receipt = await requestRaw(location.pathname, { ...withFlash, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" });
  assert.match(await receipt.text(), new RegExp(`Balance: ${balance}`));
  assert.deepEqual(receipt.headers.getSetCookie(), [signer.clear(PROBE_COOKIE)]);
  assert.doesNotMatch(await (await requestRaw(location.pathname, { cookie: memberCookie })).text(), /Balance:/);
  writeDirectory("C123", authTime, ["U123", "U456"]);
  const replay = await requestRaw(location.pathname, { cookie: `${nonmemberCookie}; ${flash}`, "sec-fetch-mode": "navigate" });
  assert.equal(replay.status, 200);
  assert.doesNotMatch(await replay.text(), new RegExp(`Balance: ${balance}`));
  context.diagnostic(`HTTP form POST followed its 303 as a document GET; fixture revision ${revision} yielded Balance: ${balance} once`);
  const botLimited = await post();
  assert.deepEqual([botLimited.status, botLimited.headers.get("retry-after")], [429, "17"]);
  for (const { message } of probeReplies) {
    const reply = await post();
    assert.equal(reply.status, 303);
    const cookie = reply.headers.getSetCookie()[0].split(";")[0];
    const page = await requestRaw(location.pathname, { cookie: `${memberCookie}; ${cookie}`, "sec-fetch-mode": "navigate" });
    const markup = await page.text();
    assert.match(markup, message);
    assert.doesNotMatch(markup, /private/);
  }
  for (let attempt = 2 + probeReplies.length; attempt < 8; attempt++) assert.equal((await post()).status, 303);
  const limited = await post();
  assert.deepEqual([limited.status, limited.headers.get("retry-after")], [429, "60"]);
  assert.equal(calls, 8);

  await context.test("open markets trade on their own route and closed markets keep the Slack link", async () => {
    const closedId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    writeFileSync(statePath, JSON.stringify({ ...marketSnapshot, markets: {
      [marketId]: market, [closedId]: { ...market, id: closedId, closeAt: new Date(authTime - 1000).toISOString() } } }));
    const tradeRoute = `${marketPath}/trade`;
    const marketPage = async (path: string, cookie = memberCookie) => {
      const html = await (await requestRaw(path, { cookie, "sec-fetch-mode": "navigate" })).text();
      checkHtml(path, parse(html));
      return html;
    };
    const lobby = await (await requestRaw("/", { cookie: memberCookie })).text();
    assert.match(lobby, /class="[^"]*\bbonyo-perch\b/, "the signed-in lobby has Bonyo");
    assert.equal(lobby.match(new RegExp(`href="${marketPath}#trade"[^>]*>Bet</a>`, "g"))?.length, 2, "the card and the featured card bet on the market page");
    const open = await marketPage(marketPath);
    checkPopovers(open, ["Price / odds", "Credits", "Market closes", "Payout", "Shares", "Settled / voided"]);
    const sell = tradeForms(authSecret, () => authTime).save("U123", marketId, {
      kind: "quote", quote: { id: "sell-quote", actorId: "U123", marketId, trade: "sell", side: "YES",
        amount: 1, shares: 1, credits: 1, expiresAt: authTime + 60_000 },
    }).split(";")[0];
    checkPopovers(await marketPage(marketPath, `${memberCookie}; ${sell}`), ["The spread"]);
    assert.match(open, new RegExp(`<form class="[^"]*" action="${tradeRoute}" method="post">`));
    assert.doesNotMatch(open, /Bet in Slack/);
    assert.match(open, /<form[\s\S]*href="https:\/\/fixture\.slack\.com\/archives\/C123\/p1001"[^>]*>[\s\S]*?Open in Slack<\/a>/);
    const fields = new Map<string, string>();
    function readTradeFields(node: DefaultTreeAdapterTypes.Node, inTrade = false) {
      if ("tagName" in node) {
        const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
        if (node.tagName === "form") inTrade = attrs.get("action") === tradeRoute;
        const name = attrs.get("name");
        const value = attrs.get("value");
        if (inTrade && node.tagName === "input" && name && value !== undefined) fields.set(name, value);
      }
      if ("content" in node) readTradeFields(node.content, inTrade);
      if ("childNodes" in node) for (const child of node.childNodes) readTradeFields(child, inTrade);
    }
    readTradeFields(parse(open));
    assert.ok(fields.get("csrf") && fields.get("request"));
    const order = new URLSearchParams({ csrf: fields.get("csrf")!, request: fields.get("request")!, trade: "buy", side: "NO", amount: "50" }).toString();
    for (const [headers, method, status, allow = null, path = tradeRoute] of [[{ origin: "" }, "POST", 403],
      [{ cookie: "" }, "POST", 401], [{ cookie: "" }, "OPTIONS", 401], [{}, "GET", 405, "POST"], [{}, "TRACE", 405, "POST"],
      [{}, "POST", 405, "GET", "/x/../markets/not-a-uuid/trade"]] as const) {
      const response = await requestRaw(path, { ...formHeaders, ...headers }, method, method === "POST" ? order : undefined);
      assert.deepEqual([response.status, response.headers.get("allow")], [status, allow], `${method} ${path}`);
    }
    const quoted = await requestRaw(tradeRoute, formHeaders, "POST", order);
    assert.deepEqual([quoted.status, quoted.headers.get("location")], [303, `${marketPath}#trade`]);
    const tradeCookie = quoted.headers.getSetCookie()[0];
    assert.match(tradeCookie, new RegExp(`; Path=${marketPath}; Secure; HttpOnly; SameSite=Lax$`));
    assert.deepEqual(trades.map(({ kind, marketId: id, side, amount }) => [kind, id, side, amount]), [["quote", marketId, "NO", 50]]);
    const review = await marketPage(marketPath, `${memberCookie}; ${tradeCookie.split(";")[0]}`);
    assert.match(review, /Your quote[\s\S]*>50<[\s\S]*>66<[\s\S]*Confirm (?:<!-- -->)?buy/);
    assert.doesNotMatch(review, /Fee: 1 credit|Total: 51 credits/);
    const fee = buyFee(50, 200);
    const paidQuote = tradeForms(authSecret, () => authTime).save("U123", marketId, {
      kind: "quote", quote: { id: "paid-quote", actorId: "U123", marketId, trade: "buy", side: "NO",
        amount: 50, shares: 66, credits: 50, fee, expiresAt: authTime + 60_000 },
    }).split(";")[0];
    const paid = (await marketPage(marketPath, `${memberCookie}; ${paidQuote}`)).replaceAll("<!-- -->", "");
    assert.match(paid, />50<[^]*Share cost[^]*Fee: 1 credit[^]*Total: 51 credits[^]*Credits for shares/);
    const shades = (html: string) => countImages(parse(html), "/bonyo-shades.webp");
    const escapedQuips = bonyoBuyQuips.map(line => line.replaceAll("'", "&#x27;"));
    assert.equal(escapedQuips.find(line => review.includes(line)), undefined);
    assert.equal(shades(review), 0);
    const filledPage = (trade: "buy" | "sell", fee?: number) => {
      const cookie = tradeForms(authSecret, () => authTime).save("U123", marketId, {
        kind: "filled", balance: 1020, quote: { id: "quote-1", actorId: "U123", marketId, trade, side: "NO",
          amount: 50, shares: 66, credits: 50, fee, redeemed: trade === "buy" ? 70 : undefined, expiresAt: authTime + 60_000 },
      }).split(";")[0];
      return marketPage(marketPath, `${memberCookie}; ${cookie}`);
    };
    const filled = await filledPage("buy");
    assert.match(filled, /70 YES \+ 70 NO cancel for 70 credits back[\s\S]*Net: \+20 credits/);
    assert.ok(filled.includes(`66 NO. ${pickBonyoBuyQuip("quote-1").replaceAll("'", "&#x27;")}`));
    assert.equal(shades(filled), 2, "the header and filled buy receipt wear shades");
    assert.match((await filledPage("buy", fee)).replaceAll("<!-- -->", ""),
      /for 51 credits\. Balance: 1,020\.[^]*Share cost: 50 credits[^]*Fee: 1 credit[^]*Total: 51 credits[^]*Net: \+19 credits/);
    const sold = await filledPage("sell");
    assert.match(sold, /Sold/);
    assert.equal(escapedQuips.find(line => sold.includes(line)), undefined);
    assert.equal(shades(sold), 0);
    const refusal = tradeForms(authSecret, () => authTime).save("U123", closedId, { kind: "notice", text: "Market is not open" });
    const closed = await marketPage(`/markets/${closedId}`, `${memberCookie}; ${refusal.split(";")[0]}`);
    assert.match(closed, /Market is not open/);
    assert.doesNotMatch(closed, /Trade shares|\/trade"/);
    assert.match(closed, /Open in Slack/);
    assert.doesNotMatch(await marketPage(marketPath, ""), /Trade shares/);
  });
});
