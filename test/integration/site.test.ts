import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import type { TestContext } from "node:test";
import { createContext, runInContext } from "node:vm";
import { openEngine } from "../../apps/bot/src/engine/index.ts";
import { createSiteHandler, siteConfig } from "../../src/site.ts";
import { SESSION_COOKIE, STATE_COOKIE } from "@monyo-markets/site-server";
import { signedCookies } from "@monyo-markets/site-server";
import { html, page } from "../../src/site-html.ts";
import { emptyState } from "@monyo-markets/contract";
import { replaceFile } from "../../apps/bot/src/storage/index.ts";

function tamper(cookie: string) {
  return cookie.replace(/\.([\w-])/, (_match, first) => first === "A" ? ".B" : ".A");
}

function fixture(context: TestContext, fetchToken?: typeof fetch) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-site-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const config = siteConfig({
    SITE_ORIGIN: "https://monyo-markets.haslinsky.net", SLACK_CLIENT_ID: "client", SLACK_CLIENT_SECRET: "secret",
    SLACK_WORKSPACE_URL: "https://fixture.slack.com/", SLACK_TEAM_ID: "T123", MARKET_CHANNEL_ID: "C123", SESSION_SECRET: "fake session secret".repeat(2),
    DATA_DIR: dataDir, PORT: "8080",
  });
  const time = { now: Date.parse("2026-12-01T12:00:00Z") };
  const statePath = join(dataDir, "state.json");
  const directoryPath = join(dataDir, "directory.json");
  writeFileSync(statePath, JSON.stringify(emptyState()));
  function directory(memberIds = ["U123"], channel = "C123", offset = 0) {
    replaceFile(directoryPath, JSON.stringify({
      version: 1, updatedAt: new Date(time.now + offset).toISOString(), channel, memberIds,
    }), writeFileSync, () => {});
  }
  directory();
  let nonce: string | null;
  const claims: Record<string, unknown> = {};
  const exchanges: string[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const handle = createSiteHandler(config, {
    now: () => time.now, log: (line) => logs.push(line), logSnapshotError: (line) => warnings.push(line),
    async fetchToken(url, options) {
      exchanges.push(String(url));
      if (fetchToken) return fetchToken(url, options);
      const payload = Buffer.from(JSON.stringify({
        iss: "https://slack.com", aud: ["client"], exp: time.now / 1000 + 60,
        nonce, "https://slack.com/team_id": "T123", "https://slack.com/user_id": "U123", ...claims,
      })).toString("base64url");
      return Response.json({ ok: true, id_token: `header.${payload}.signature`, access_token: "ignored" });
    },
  });
  const request = (url: string, headers: IncomingHttpHeaders = {}, method = "GET", form?: string) =>
    handle({ url, method, headers: { host: config.host.toUpperCase(), ...headers }, body: form === undefined
      ? undefined : Object.assign(Readable.from([Buffer.from(form)]), { headers }) as IncomingMessage });
  async function start() {
    const result = await request("/auth/start");
    const authorize = new URL(String(result.headers.Location));
    nonce = authorize.searchParams.get("nonce");
    const state = authorize.searchParams.get("state");
    return {
      cookie: String(result.headers["Set-Cookie"]).split(";")[0], state, nonce,
      path: `/auth/callback?code=test-code&state=${state}`,
    };
  }
  async function signIn() {
    const attempt = await start();
    const result = await request(attempt.path, { cookie: attempt.cookie });
    assert.equal(result.headers.Location, "/");
    return (result.headers["Set-Cookie"] as string[])[1].split(";")[0];
  }
  return { request, start, signIn, time, claims, exchanges, logs, warnings, directory, directoryPath, statePath, config };
}

test("the next lobby request follows the admin's theme setting", async (context) => {
  const site = fixture(context);
  const engine = openEngine({ dataDir: site.config.dataDir, now: () => site.time.now, adminIds: ["U123"] });
  context.after(() => engine[Symbol.dispose]());
  const headers = { cookie: await site.signIn() };
  engine.act("U123", { kind: "setTheme", selection: "off" });
  const off = await site.request("/", headers);
  assert.equal(off.status, 200);
  assert.doesNotMatch(off.body, /data-theme=/);
  engine.act("U123", { kind: "setTheme", selection: "auto" });
  assert.match((await site.request("/", headers)).body, /data-theme="christmas"/);
  site.time.now = Date.parse("2026-07-04T16:00:00Z");
  site.directory();
  headers.cookie = await site.signIn();
  engine.act("U123", { kind: "setTheme", selection: "christmas" });
  assert.match((await site.request("/", headers)).body, /data-theme="christmas"/);
});

test("a channel member can open a market and receives 404 for an unknown ID", async (context) => {
  const site = fixture(context);
  const id = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
  const date = new Date(site.time.now).toISOString();
  const question = "Can you see this market?";
  const malformed = "stored-invalid-id";
  const market = { id, question, criteria: "Visible to members", creatorId: "U123",
    excludedIds: [], jobDeclaration: "not-about-a-job", createdAt: date, closeAt: date,
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {} };
  writeFileSync(site.statePath, JSON.stringify({ ...emptyState(),
    markets: { [id]: market, [malformed]: { ...market, id: malformed } } }));
  const headers = { cookie: await site.signIn() };
  const found = await site.request("/markets/" + id, headers);
  assert.match(found.body, /data-theme="christmas"><div class="theme-fx theme-fx-christmas" aria-hidden="true">/);
  for (const path of ["/", "/me", "/players/U123", "/leaderboard", "/results"]) {
    const response = await site.request(path, headers);
    assert.equal(response.status, 200);
    assert.match(response.body, /data-theme="christmas"/);
    assert.doesNotMatch(response.body, /Have a merry Christmas!|class="announcement"/);
  }
  const missingIds = ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "toString", "__proto__", malformed];
  const missing = await Promise.all(missingIds.map((key) => site.request("/markets/" + key, headers)));
  assert.deepEqual([found.status, found.body.includes(question), ...missing.map(({ status }) => status)],
    [200, true, 404, 404, 404, 404]);
  const guest = () => site.request("/", { accept: "text/html" });
  const signedOut = await guest();
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.body, /Sign in with Slack/);
  site.time.now = Date.parse("2027-01-03T05:00:00Z");
  site.directory();
  const afterHeaders = { cookie: await site.signIn() };
  assert.equal((await guest()).body, signedOut.body);
  assert.equal((await site.request("/markets/" + missingIds[0], afterHeaders)).body, missing[0].body);
  const after = await site.request("/", afterHeaders);
  assert.equal(after.status, 200);
  assert.match(after.body, /data-theme="winter"/);
  assert.doesNotMatch(after.body, /christmas/i);
});

test("the lobby dismisses only the rendered announcement after checking the origin and CSRF token", async (context) => {
  const site = fixture(context);
  const engine = openEngine({ dataDir: site.config.dataDir, now: () => site.time.now, adminIds: ["U123"] });
  context.after(() => engine[Symbol.dispose]());
  const cookie = await site.signIn();
  const lobby = (cookies = cookie) => site.request("/", { cookie: cookies }).then(({ body }) => body);
  engine.act("U123", { kind: "setAnnouncement", text: '<news "here">' });
  const before = await lobby();
  assert.match(before, /&lt;news &quot;here&quot;&gt;/);
  const id = /name="id" value="([0-9a-f]{32})"/.exec(before)?.[1];
  const token = /name="csrf" value="([0-9a-f]{64})"/.exec(before)?.[1];
  const post = (csrf = token, origin = site.config.origin) => site.request("/announcement/dismiss?return=https://elsewhere.example", {
    cookie, origin, "content-type": "application/x-www-form-urlencoded",
  }, "POST", `csrf=${csrf}&id=${id}`);
  const refused = [await post("bad"), await post(token, "https://elsewhere.example")];
  assert.deepEqual(refused.map(({ status, headers }) => [status, headers["Set-Cookie"]]), [[403, undefined], [403, undefined]]);
  const dismissed = await post();
  assert.deepEqual([dismissed.status, dismissed.headers.Location], [303, `${site.config.origin}/`]);
  assert.equal(dismissed.headers["Set-Cookie"], `__Host-monyo-announcement=${id}; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`);
  const dismissedBrowser = `${cookie}; ${String(dismissed.headers["Set-Cookie"]).split(";")[0]}`;
  assert.doesNotMatch(await lobby(dismissedBrowser), /class="announcement"/);
  engine.act("U123", { kind: "setAnnouncement", text: "Replacement announcement" });
  const replacement = await lobby(dismissedBrowser);
  const replacementId = /name="id" value="([0-9a-f]{32})"/.exec(replacement)?.[1];
  assert.ok(replacementId && replacementId !== id, "The old cookie must leave the replacement and its new ID visible");
  assert.match(replacement, /<span>Replacement announcement<\/span>/, "The replacement text must be rendered");
  assert.equal((await post()).headers["Set-Cookie"], undefined);
  const malformed = { id: "malformed", text: "Announcement", setAt: new Date(site.time.now).toISOString(), setBy: "U123" };
  replaceFile(site.statePath, JSON.stringify({ ...emptyState(), announcement: malformed }), writeFileSync, () => {});
  assert.doesNotMatch(await lobby(), /class="announcement"/);
});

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
    assert.equal((await site.request(path, { cookie })).status, 400);
    assert.deepEqual(site.exchanges, failure.endsWith("state") ? [] : ["https://slack.com/api/openid.connect.token"]);
  });
}

test("directory gates callback and browsing, while sign-out remains available", async (context) => {
  const site = fixture(context);
  const cookie = await site.signIn();
  site.directory(["U456"]);
  const attempt = await site.start();
  const denied = await site.request(attempt.path, { cookie: attempt.cookie });
  assert.equal(denied.status, 403);
  assert.doesNotMatch(String(denied.headers["Set-Cookie"]), /__Host-monyo-session=[\w-]/);
  assert.equal((await site.request("/", { cookie })).status, 403);
  site.directory();
  site.time.now += 180_001;
  assert.equal((await site.request("/", { cookie })).status, 503);
  site.directory(["U123"], "C456");
  assert.equal((await site.request("/", { cookie })).status, 503);
  site.directory(undefined, undefined, 1);
  assert.equal((await site.request("/", { cookie })).status, 503);
  site.directory();
  assert.equal((await site.request("/", { cookie })).status, 200);
  rmSync(site.directoryPath);
  assert.equal((await site.request("/", { cookie })).status, 503);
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

test("state and session cookie signatures cannot be replayed across purposes", async (context) => {
  const site = fixture(context);
  const { state, nonce, path } = await site.start();
  const signer = signedCookies(site.config.secret, () => site.time.now);
  const payload = { state, nonce, userId: "U123" };
  const replay = (from: string, to: string) => signer.sign(from, payload, 600).split(";")[0].replace(from, to);
  const stateAsSession = await site.request("/", { cookie: replay(STATE_COOKIE, SESSION_COOKIE) });
  const sessionAsState = await site.request(path, { cookie: replay(SESSION_COOKIE, STATE_COOKIE) });
  assert.deepEqual([stateAsSession.status, sessionAsState.status], [401, 400]);
});

test("Host and cookies gate browsing while health checks and the sign-in link stay available", async (context) => {
  const { request, signIn } = fixture(context);
  const navigation = await request("/", { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" });
  assert.match(navigation.body, /<a href="\/auth\/start">Sign in with Slack<\/a>/);
  assert.equal((await request("/", { "sec-fetch-mode": "cors", accept: "text/html" })).status, 401);
  const cookie = await signIn();
  assert.equal((await request("/", { cookie, host: "other.example" })).status, 400);
  assert.equal((await request("/healthz", { host: "other.example" })).status, 200);
  assert.equal((await request("/", { cookie: `junk; ${cookie}; other=one; other=bad value` })).status, 200);
  assert.equal((await request("/", { cookie: `${cookie}; ${cookie}` })).status, 401);
});

test("invalid callback inputs stay local, log only the path and return protected retry pages", async (context) => {
  const { request, start, exchanges, logs } = fixture(context);
  const { path, cookie, state } = await start();
  for (const [field, valid] of [["code", `state=${state}`], ["state", "code=test-code"]]) {
    const queries = [valid, ...["", "%20", "x".repeat(2049)].map((value) => `${valid}&${field}=${value}`)];
    for (const query of queries) assert.equal((await request(`/auth/callback?${query}`, { cookie })).status, 400);
  }
  for (const extra of ["&code=", "&state=wrong", "&error=denied&error=denied"]) {
    assert.equal((await request(path + extra, { cookie })).status, 400);
  }
  const error = await request(path + "&error=access_denied", { cookie });
  assert.match(error.body, /<a href="\/auth\/start">Try again<\/a>/);
  assert.equal(exchanges.length, 0);
  assert.deepEqual(new Set(logs.slice(1)), new Set(["GET /auth/callback 400"]));
  assert.match(String(error.headers["Content-Security-Policy"]), /^default-src 'none';/);
  for (const [name, value] of Object.entries({
    "X-Content-Type-Options": "nosniff", "Strict-Transport-Security": "max-age=31536000",
    "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "Cache-Control": "private, no-store",
  })) assert.equal(error.headers[name], value);
});

test("with a fake Slack fetch, auth caps concurrent exchanges, frees an aborted slot and limits each IP", async (context) => {
  const deadlines: AbortController[] = [];
  context.after(() => deadlines.forEach((deadline) => deadline.abort()));
  context.mock.method(AbortSignal, "timeout", (duration: number) => {
    assert.equal(duration, 10_000);
    const deadline = new AbortController();
    deadlines.push(deadline);
    return deadline.signal;
  });
  const { request, start } = fixture(context, (_url, options) => new Promise((_resolve, reject) => {
    const signal = options?.signal;
    assert.ok(signal);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const { path, cookie } = await start();
  const active = Array.from({ length: 4 }, () => request(path, { cookie }));
  const fifth = request(path, { cookie });
  assert.equal(deadlines.length, 4);
  assert.equal((await fifth).status, 429);
  deadlines[0].abort();
  const aborted = await active[0];
  assert.equal(aborted.status, 502);
  assert.match(aborted.body, /<a href="\/auth\/start">Try again<\/a>/);
  const resumed = request(path, { cookie });
  deadlines[4]?.abort();
  assert.equal((await resumed).status, 502);
  for (const deadline of deadlines) deadline.abort();
  await Promise.all(active);
  const fromOffice = () => request("/auth/start", { "cf-connecting-ip": "192.0.2.1" });
  for (let count = 0; count < 30; count++) assert.equal((await fromOffice()).status, 302);
  assert.equal((await fromOffice()).status, 429);
  assert.equal((await request("/auth/start", { "cf-connecting-ip": "192.0.2.2" })).status, 302);
});

test("auth shares IPv6 /64 buckets and evicts the oldest bucket when full", async (context) => {
  const { request } = fixture(context);
  const auth = (address: string, path = "/auth/start") => request(path, { "cf-connecting-ip": address });
  const oldest = "2001:db8:abcd::1";
  for (let count = 0; count < 30; count++) assert.equal((await auth(oldest)).status, 302);
  assert.equal((await auth("2001:0DB8:ABCD:0000:ffff::2")).status, 429);
  assert.equal((await auth(oldest, "/auth/unknown")).status, 401);
  for (let index = 0; index < 4095; index++) {
    assert.equal((await auth(`10.20.${Math.floor(index / 256)}.${index % 256}`)).status, 302);
  }
  assert.equal((await auth("192.0.2.1")).status, 302);
  assert.equal((await auth(oldest)).status, 302);
});

test("user text is escaped when nested in a page", () => {
  const text = `<script>& "quoted" 'text'</script>`;
  const output = page("Monyo", html`<p>${text}</p>`);
  assert.match(output, /<p>&lt;script&gt;&amp; &quot;quoted&quot; &#39;text&#39;&lt;\/script&gt;<\/p>/);
});

test("state requires a snapshot at startup and falls back after a bad replacement", async (context) => {
  const site = fixture(context);
  const cookie = await site.signIn();
  replaceFile(site.statePath, "broken", writeFileSync, () => {});
  assert.equal((await site.request("/", { cookie })).status, 200);
  assert.equal((await site.request("/", { cookie })).status, 200);
  assert.deepEqual(site.warnings, ["state.json reload failed"]);
  rmSync(site.statePath);
  assert.throws(() => createSiteHandler(site.config), { code: "ENOENT" });
});

test("a channel member can open the leaderboard", async (context) => {
  const site = fixture(context);
  const response = await site.request("/leaderboard", { cookie: await site.signIn() });
  assert.equal(response.status, 200);
  assert.match(response.body, /<h1[^>]*>Leaderboard<\/h1>/);
});

test("results are reached through membership and show the signed-in viewer's outcome", async (context) => {
  const site = fixture(context);
  site.directory(["U123", "U456"]);
  const snapshot = emptyState();
  const player = { balance: 1000, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null };
  snapshot.players = { U123: player, U456: player };
  const at = new Date(site.time.now).toISOString();
  snapshot.markets.final = {
    id: "final", creatorId: "U123", question: "Same market", criteria: "Criteria",
    jobDeclaration: "not-about-a-job", createdAt: at, closeAt: at, excludedIds: [],
    earlyClosed: false, liquidity: 100, outstanding: { YES: 20, NO: 10 },
    settlement: { status: "resolved", winner: "YES", settledAt: at },
    positions: { U123: { shares: { YES: 20, NO: 0 }, netCredits: 8 },
      U456: { shares: { YES: 0, NO: 10 }, netCredits: -4 } },
  };
  replaceFile(site.statePath, JSON.stringify(snapshot), writeFileSync, () => {});
  const winner = await site.signIn();
  site.claims["https://slack.com/user_id"] = "U456";
  const loser = await site.signIn();
  const win = /You won<\/span><b>\+8<\/b>/;
  const loss = /You lost<\/span><b>4<\/b>/;
  for (const [cookie, own, other] of [[winner, win, loss], [loser, loss, win]] as const) {
    const response = await site.request("/results", { cookie });
    assert.equal(response.status, 200);
    assert.match(response.body, own);
    assert.doesNotMatch(response.body, other);
  }
  site.directory(["U123"]);
  assert.equal((await site.request("/results", { cookie: loser })).status, 403);
});

test("countdown script is public and the CSP allows same-origin scripts", async (context) => {
  const site = fixture(context);
  const [css, script] = await Promise.all([site.request("/site.css"), site.request("/site.js")]);
  assert.equal(css.status, 200);
  assert.equal(script.status, css.status);
  assert.equal(script.headers["Content-Type"], "text/javascript; charset=utf-8");
  assert.equal(script.headers["Content-Security-Policy"], "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
});

function countdownFixture(source: string, closeAt?: string, missing?: "date" | "digit") {
  let now = 0;
  let tick: (() => void) | undefined;
  let label = "Server label";
  const labels = [label];
  const classes = new Set<string>();
  const digits = Array.from({ length: missing === "digit" ? 2 : 3 }, () => ({ textContent: "initial" }));
  const date = { before(_separator: unknown, cell: { children: typeof digits }) { digits.push(cell.children[0]); } };
  const clock = {
    dataset: { closeAt }, textContent: "Server clock",
    classList: { toggle(name: string, on: boolean) { if (on) classes.add(name); else classes.delete(name); } },
    querySelector: (selector: string) => selector === ".clock-when" && missing !== "date" ? date : null,
    querySelectorAll: (selector: string) => selector === ".clock-cell b" ? digits.slice() : [],
    setAttribute(name: string, value: string) {
      if (name === "role") { assert.equal(value, "group"); return; }
      assert.equal(name, "aria-label");
      label = value;
      labels.push(value);
    },
    removeAttribute() { label = ""; },
  };
  const globals = {
    document: {
      querySelectorAll: () => [clock],
      createElement: () => ({
        textContent: "", children: [] as typeof digits, setAttribute() {},
        append(...children: typeof digits) { this.children.push(...children); },
      }),
    },
    Date: class extends Date { static now() { return now; } },
    setInterval(callback: () => void, delay: number) { assert.equal(delay, 1000); tick = callback; return 42; },
    clearInterval(timer: number) { assert.equal(timer, 42); tick = undefined; },
  };
  const context = createContext(globals);
  const globalKeys = Object.keys(globals);
  runInContext(source, context);
  assert.deepEqual(Object.keys(globals), globalKeys);
  return {
    clock, classes, labels, digits, get label() { return label; }, get running() { return tick !== undefined; },
    step(time: number) { now = time; assert.ok(tick); tick(); },
  };
}

test("the served countdown ticks, flashes in the final hour, and stops before displaying all zeros", async (context) => {
  const { body } = await fixture(context).request("/site.js");
  const close = (25 * 3600 + 125) * 1000;
  const clock = countdownFixture(body, new Date(close).toISOString());
  const digits = () => clock.digits.map(({ textContent }) => textContent);
  assert.deepEqual(digits(), ["01", "01", "02", "05"]);
  assert.equal(clock.classes.has("is-final"), false);
  assert.equal(clock.label, "Closes in 1 day 1 hour 2 minutes");
  clock.step(1000);
  assert.deepEqual(digits(), ["01", "01", "02", "04"]);
  assert.equal(clock.labels.length, 2);
  clock.step(close - 3_600_001);
  assert.equal(clock.classes.has("is-final"), false);
  clock.step(close - 3_600_000);
  assert.equal(clock.classes.has("is-final"), true);
  assert.equal(clock.label, "Closes in 1 hour");
  clock.step(close - 1000);
  assert.deepEqual(digits(), ["00", "00", "00", "01"]);
  clock.step(close - 999);
  assert.equal(clock.clock.textContent, "Closed");
  assert.equal(clock.label, "Closed");
  assert.equal(clock.classes.has("is-final"), false);
  assert.equal(clock.running, false);

  for (const remaining of [0, 999]) {
    const expired = countdownFixture(body, new Date(remaining).toISOString());
    assert.equal(expired.clock.textContent, "Closed");
    assert.equal(expired.running, false);
  }
});

test("the served countdown leaves incomplete clocks untouched", async (context) => {
  const { body } = await fixture(context).request("/site.js");
  const close = new Date(60_000).toISOString();
  const clocks = [[undefined], ["invalid"], [close, "date"], [close, "digit"]] as const;
  for (const [closeAt, missing] of clocks) {
    const clock = countdownFixture(body, closeAt, missing);
    assert.equal(clock.clock.textContent, "Server clock");
    assert.equal(clock.label, "Server label");
    assert.equal(clock.classes.size, 0);
    assert.deepEqual(clock.digits.map(({ textContent }) => textContent), Array(missing === "digit" ? 2 : 3).fill("initial"));
    assert.equal(clock.running, false);
  }
});
