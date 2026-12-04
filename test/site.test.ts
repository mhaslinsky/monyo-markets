import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingHttpHeaders } from "node:http";
import test from "node:test";
import type { TestContext } from "node:test";
import { createSiteHandler, siteConfig } from "../src/site.ts";
import { html, page } from "../src/site-html.ts";
import { emptyState } from "../src/state.ts";

function tamper(cookie: string) {
  return cookie.replace(/\.([\w-])/, (_match, first) => first === "A" ? ".B" : ".A");
}

function fixture(context: TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-site-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const config = siteConfig({
    SITE_ORIGIN: "https://monyo-markets.haslinsky.net", SLACK_CLIENT_ID: "client", SLACK_CLIENT_SECRET: "secret",
    SLACK_TEAM_ID: "T123", MARKET_CHANNEL_ID: "C123", SESSION_SECRET: "fake session secret".repeat(2),
    DATA_DIR: dataDir, PORT: "8080",
  });
  const time = { now: Date.parse("2026-12-01T12:00:00Z") };
  const statePath = join(dataDir, "state.json");
  const directoryPath = join(dataDir, "directory.json");
  writeFileSync(statePath, JSON.stringify(emptyState()));
  function directory(memberIds = ["U123"], channel = "C123") {
    writeFileSync(directoryPath, JSON.stringify({
      version: 1, updatedAt: new Date(time.now).toISOString(), channel, memberIds,
    }));
  }
  directory();
  let nonce: string | null;
  const claims: Record<string, unknown> = {};
  const exchanges: string[] = [];
  const handle = createSiteHandler(config, {
    now: () => time.now, log: () => {}, logSnapshotError: () => {},
    async fetchToken(url) {
      exchanges.push(String(url));
      const payload = Buffer.from(JSON.stringify({
        iss: "https://slack.com", aud: ["client"], exp: time.now / 1000 + 60,
        nonce, "https://slack.com/team_id": "T123", "https://slack.com/user_id": "U123", ...claims,
      })).toString("base64url");
      return Response.json({ ok: true, id_token: `header.${payload}.signature`, access_token: "ignored" });
    },
  });
  const request = (url: string, headers: IncomingHttpHeaders = {}, method = "GET") =>
    handle({ url, method, headers: { host: config.host.toUpperCase(), ...headers } });
  async function start() {
    const result = await request("/auth/start");
    const authorize = new URL(String(result.headers.Location));
    nonce = authorize.searchParams.get("nonce");
    return {
      cookie: String(result.headers["Set-Cookie"]).split(";")[0],
      path: `/auth/callback?code=test-code&state=${authorize.searchParams.get("state")}`,
    };
  }
  async function signIn() {
    const attempt = await start();
    const result = await request(attempt.path, { cookie: attempt.cookie });
    assert.equal(result.status, 302);
    assert.equal(result.headers.Location, "/");
    return (result.headers["Set-Cookie"] as string[])[1].split(";")[0];
  }
  return { request, start, signIn, time, claims, exchanges, directory, directoryPath, statePath, config };
}

for (const failure of ["tampered state", "expired state", "wrong state", "nonce", "expiry", "team"]) {
  test(`callback rejects ${failure}`, async (context) => {
    const site = fixture(context);
    let { cookie, path } = await site.start();
    if (failure === "tampered state") cookie = tamper(cookie);
    if (failure === "expired state") site.time.now += 600_000;
    if (failure === "wrong state") path = path.replace(/state=.*/, "state=wrong");
    if (failure === "nonce") site.claims.nonce = "wrong";
    if (failure === "expiry") site.claims.exp = site.time.now / 1000 - 1;
    if (failure === "team") site.claims["https://slack.com/team_id"] = "T456";
    site.directory();
    const result = await site.request(path, { cookie });
    assert.equal(result.status, 400);
    assert.equal(result.headers["Referrer-Policy"], "no-referrer");
    assert.deepEqual(site.exchanges, failure.endsWith("state") ? [] : ["https://slack.com/api/openid.connect.token"]);
  });
}

test("directory gates callback and browsing, while sign-out remains available", async (context) => {
  const site = fixture(context);
  const cookie = await site.signIn();
  assert.equal((await site.request("/", { cookie })).status, 200);
  site.directory(["U456"]);
  const attempt = await site.start();
  const denied = await site.request(attempt.path, { cookie: attempt.cookie });
  assert.equal(denied.status, 403);
  assert.doesNotMatch(String(denied.headers["Set-Cookie"]), /__Host-monyo-session=[\w-]/);
  const removed = await site.request("/", { cookie });
  assert.equal(removed.status, 403);
  assert.match(removed.body, /You need to be in #monyo-markets to see this/);
  site.directory();
  site.time.now += 180_001;
  assert.equal((await site.request("/", { cookie })).status, 503);
  site.directory(["U123"], "C456");
  assert.equal((await site.request("/", { cookie })).status, 503);
  site.directory();
  assert.equal((await site.request("/", { cookie })).status, 200);
  rmSync(site.directoryPath);
  const missing = await site.request("/", { cookie });
  assert.equal(missing.status, 503);
  assert.match(missing.body, /Couldn't check channel membership|Couldn&#39;t check channel membership/);
  assert.equal((await site.request("/auth/logout", { cookie }, "POST")).status, 403);
  const logout = await site.request("/auth/logout", { cookie, origin: site.config.origin }, "POST");
  assert.equal(logout.status, 303);
  assert.match(String(logout.headers["Set-Cookie"]), /^__Host-monyo-session=; Max-Age=0/);
});

for (const failure of ["tampered", "expired", "future-dated"]) {
  test(`browsing rejects a ${failure} session`, async (context) => {
    const site = fixture(context);
    let cookie = await site.signIn();
    if (failure === "tampered") cookie = tamper(cookie);
    if (failure === "expired") site.time.now += 43_200_000;
    if (failure === "future-dated") site.time.now -= 1000;
    site.directory();
    assert.equal((await site.request("/", { cookie })).status, 401);
  });
}

test("signed-out navigation shows a sign-in link and other requests receive 401", async (context) => {
  const { request } = fixture(context);
  const navigation = await request("/", { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" });
  assert.equal(navigation.status, 200);
  assert.match(navigation.body, /<a href="\/auth\/start">Sign in with Slack<\/a>/);
  const background = await request("/", { "sec-fetch-mode": "cors", accept: "text/html" });
  assert.equal(background.status, 401);
  assert.equal(background.headers["Cache-Control"], "private, no-store");
});

test("user text is escaped when nested in a page", () => {
  const text = `<script>& "quoted" 'text'</script>`;
  const output = page("Monyo", html`<p>${text}</p>`);
  assert.match(output, /<p>&lt;script&gt;&amp; &quot;quoted&quot; &#39;text&#39;&lt;\/script&gt;<\/p>/);
});

test("state requires a snapshot at startup and falls back after a bad replacement", async (context) => {
  const site = fixture(context);
  const cookie = await site.signIn();
  writeFileSync(site.statePath, "broken");
  assert.equal((await site.request("/", { cookie })).status, 200);
  rmSync(site.statePath);
  assert.throws(() => createSiteHandler(site.config), { code: "ENOENT" });
});
