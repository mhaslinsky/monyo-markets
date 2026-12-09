import assert from "node:assert/strict";
import test from "node:test";
import { createAuthHandlers, document, getSession, html, page, parseCookies, SESSION_COOKIE, signedCookies, siteCookies, STATE_COOKIE } from "@monyo-markets/site-server";
import { authNonce, authOrigin, authSecret, authTime, slack, slackToken } from "./fixtures/slack-auth.ts";

for (const failure of ["missing state", "tampered state", "expired state", "wrong state", "duplicate cookie",
  "duplicate code", "duplicate state", "nonce", "expiry", "team", "exchange", "none"]) {
  test(`shared Slack auth handles ${failure}`, async () => {
    let now = authTime;
    let exchanges = 0;
    const config = { origin: authOrigin, secret: authSecret, slack };
    const auth = createAuthHandlers({ now: () => now, async fetchToken(url) {
      assert.equal(String(url), "https://slack.com/api/openid.connect.token");
      exchanges++;
      if (failure === "exchange") throw new Error("Unavailable");
      return slackToken(failure === "nonce" ? "wrong" : nonce, {
        ...(failure === "expiry" ? { exp: now / 1000 } : {}),
        ...(failure === "team" ? { "https://slack.com/team_id": "T456" } : {}),
      });
    } });
    const start = auth.start(config, failure === "tampered state" ? "/markets/abc" : undefined);
    assert.equal(start.status, 302);
    const params = new URL(String(start.headers.Location)).searchParams;
    const nonce = params.get("nonce");
    const query = new URLSearchParams({ code: "fixture-code", state: String(params.get("state")) });
    let cookie = String(start.headers["Set-Cookie"]).split(";")[0];
    if (failure === "missing state") query.delete("state");
    if (failure === "tampered state") cookie += "x";
    if (failure === "expired state") now += 600_000;
    if (failure === "wrong state") query.set("state", "wrong");
    if (failure === "duplicate cookie") cookie += "; " + cookie;
    if (failure === "duplicate code") query.append("code", "again");
    if (failure === "duplicate state") query.append("state", "again");

    const response = await auth.callback(config, query, parseCookies(cookie), () => ({ status: 200 }));
    const reachedSlack = ["nonce", "expiry", "team", "exchange", "none"].includes(failure);
    assert.equal(exchanges, Number(reachedSlack));
    assert.equal(response.status, failure === "none" ? 302 : failure === "exchange" ? 502 : 400);
    if (failure === "none") assert.equal(response.headers.Location, "/");
    const signer = siteCookies(authSecret, () => now);
    assert.deepEqual(response.headers["Set-Cookie"], failure === "none"
      ? [signer.clearState(), signer.session("U123")] : reachedSlack ? signer.clearState() : undefined);
  });
}

test("successful Slack sign-in returns to a valid local path or the lobby", async () => {
  const config = { origin: authOrigin, secret: authSecret, slack };
  let nonce: string | null = null;
  const auth = createAuthHandlers({ now: () => authTime, fetchToken: async () => slackToken(nonce) });
  for (const next of ["/markets/abc", "/markets/abc?view=one%20two&sort=new", "", "//evil.example", "/\\evil.example",
    "https://evil.example", "/auth/start", "/%61uth/start", "/local/..//evil.example", "/" + "x".repeat(599), "/bad\npath"]) {
    const start = auth.start(config, next);
    const params = new URL(String(start.headers.Location)).searchParams;
    nonce = params.get("nonce");
    const query = new URLSearchParams({ code: "fixture-code", state: params.get("state") ?? "" });
    const cookies = parseCookies(String(start.headers["Set-Cookie"]).split(";")[0]);
    const expected = next.startsWith("/markets/") ? next : undefined;
    assert.ok(signedCookies(authSecret, () => authTime).verify(STATE_COOKIE, cookies.get(STATE_COOKIE), 600)?.next === expected);
    const response = await auth.callback(config, query, cookies, () => ({ status: 200 }));
    assert.equal(response.status, 302);
    assert.equal(response.headers.Location, expected ?? "/", JSON.stringify(next));
  }
});

test("invalid Slack callback inputs return a retry page without contacting Slack", async () => {
  const config = { origin: authOrigin, secret: authSecret, slack };
  const signer = signedCookies(authSecret, () => authTime);
  let exchanges = 0;
  const auth = createAuthHandlers({ now: () => authTime, async fetchToken() {
    exchanges++;
    return slackToken(authNonce);
  } });
  for (const [code, state, error] of [
    [undefined, "fixture-state"], ["", "fixture-state"], [" ", "fixture-state"], ["x".repeat(2049), "fixture-state"],
    ["fixture-code", ""], ["fixture-code", " "], ["fixture-code", "x".repeat(129)],
    ["fixture-code", "fixture-state", "access_denied"], ["fixture-code", "fixture-state", "denied"],
  ] as const) {
    const query = new URLSearchParams({ state });
    if (code !== undefined) query.set("code", code);
    if (error) query.set("error", error);
    const cookie = signer.sign(STATE_COOKIE, { state, nonce: authNonce }, 600).split(";")[0];
    const response = await auth.callback(config, query, parseCookies(cookie), () => ({ status: 200 }));
    assert.equal(exchanges, 0, "invalid callback contacted Slack");
    assert.equal(response.status, 400);
    assert.match(response.body, /<a href="\/auth\/start">Try again<\/a>/);
  }
});

test("shared HTML escapes text in the title and nested body", () => {
  const text = '<script>& "quoted" \'text\'</script>';
  const content = html`<p>${text}</p>`;
  for (const output of [page(text, content), document(text, content)]) {
    assert.match(output, /<title>&lt;script&gt;&amp; &quot;quoted&quot; &#39;text&#39;&lt;\/script&gt;<\/title>/);
    assert.match(output, /<p>&lt;script&gt;&amp; &quot;quoted&quot; &#39;text&#39;&lt;\/script&gt;<\/p>/);
  }
});

test("shared Slack auth resets the IP limit at the next minute", () => {
  let now = authTime;
  const { allowAuth } = createAuthHandlers({ now: () => now });
  for (let count = 0; count < 30; count++) assert.equal(allowAuth("192.0.2.1"), true);
  assert.equal(allowAuth("192.0.2.1"), false);
  now += 60_000;
  assert.equal(allowAuth("192.0.2.1"), true);
});

test("state and session cookie signatures cannot be replayed across purposes", () => {
  const signer = signedCookies(authSecret, () => authTime);
  const payload = { state: "fixture-state", nonce: authNonce, userId: "U123" };
  const state = signer.sign(STATE_COOKIE, payload, 600).split(";")[0];
  const session = signer.sign(SESSION_COOKIE, payload, 600).split(";")[0];
  const auth = siteCookies(authSecret, () => authTime);
  assert.equal(auth.nonce(parseCookies(state).get(STATE_COOKIE), payload.state), authNonce);
  assert.equal(getSession(state.replace(STATE_COOKIE, SESSION_COOKIE), authSecret, () => authTime), null);
  assert.equal(auth.nonce(parseCookies(session.replace(SESSION_COOKIE, STATE_COOKIE)).get(STATE_COOKIE), payload.state), undefined);
});

test("shared Slack auth caps concurrent exchanges and frees an aborted slot", async context => {
  const deadlines: AbortController[] = [];
  const suppliedSignals: (AbortSignal | null | undefined)[] = [];
  context.after(() => deadlines.forEach(deadline => deadline.abort()));
  context.mock.method(AbortSignal, "timeout", (duration: number) => {
    assert.equal(duration, 10_000);
    const deadline = new AbortController();
    deadlines.push(deadline);
    return deadline.signal;
  });
  const auth = createAuthHandlers({ now: () => authTime, fetchToken: (_url, options) => new Promise((_resolve, reject) => {
    const signal = options?.signal;
    suppliedSignals.push(signal);
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  }) });
  const config = { origin: authOrigin, secret: authSecret, slack };
  const state = signedCookies(authSecret, () => authTime).sign(STATE_COOKIE, { state: "fixture-state", nonce: authNonce }, 600);
  const query = new URLSearchParams({ code: "fixture-code", state: "fixture-state" });
  const callback = () => auth.callback(config, query, parseCookies(state.split(";")[0]), () => ({ status: 200 }));
  const active = Array.from({ length: 4 }, callback);
  assert.equal((await callback()).status, 429);
  assert.equal(deadlines.length, 4);
  assert.equal(suppliedSignals.length, 4);
  for (const [index, deadline] of deadlines.entries()) {
    assert.equal(suppliedSignals[index], deadline.signal, `fetchToken signal for exchange ${index + 1}`);
  }
  deadlines[0].abort();
  assert.equal((await active[0]).status, 502);
  const resumed = callback();
  assert.equal(suppliedSignals[4], deadlines[4].signal, "fetchToken signal for the resumed exchange");
  deadlines[4].abort();
  assert.equal((await resumed).status, 502);
  deadlines.forEach(deadline => deadline.abort());
  await Promise.all(active);
});

test("auth shares IPv6 /64 buckets and evicts the oldest bucket when full", () => {
  const { allowAuth } = createAuthHandlers({ now: () => authTime });
  const oldest = "2001:db8:abcd::1";
  for (let count = 0; count < 30; count++) assert.equal(allowAuth(oldest), true);
  assert.equal(allowAuth("2001:0DB8:ABCD:0000:ffff::2"), false);
  for (let index = 0; index < 4095; index++) assert.equal(allowAuth(`10.20.${Math.floor(index / 256)}.${index % 256}`), true);
  assert.equal(allowAuth("192.0.2.1"), true);
  assert.equal(allowAuth(oldest), true);
});
