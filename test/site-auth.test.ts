import assert from "node:assert/strict";
import test from "node:test";
import { createAuthHandlers, parseCookies, siteCookies } from "@monyo-markets/site-server";
import { authOrigin, authSecret, authTime, slack, slackToken } from "./fixtures/slack-auth.ts";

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
    const start = auth.start(config);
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
    const signer = siteCookies(authSecret, () => now);
    assert.deepEqual(response.headers["Set-Cookie"], failure === "none"
      ? [signer.clearState(), signer.session("U123")] : reachedSlack ? signer.clearState() : undefined);
  });
}

test("shared Slack auth resets the IP limit at the next minute", () => {
  let now = authTime;
  const { allowAuth } = createAuthHandlers({ now: () => now });
  for (let count = 0; count < 30; count++) assert.equal(allowAuth("192.0.2.1"), true);
  assert.equal(allowAuth("192.0.2.1"), false);
  now += 60_000;
  assert.equal(allowAuth("192.0.2.1"), true);
});
