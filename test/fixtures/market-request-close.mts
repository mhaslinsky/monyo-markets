import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import type { Market } from "@monyo-markets/contract";
import { SESSION_COOKIE, signedCookies } from "@monyo-markets/site-server";
import { NextRequest } from "next/server.js";
import { currentSiteRequest, registerNodeServer } from "../../apps/site/instrumentation-node.ts";
import { proxy } from "../../apps/site/proxy.ts";
import { authOrigin, authSecret, authTime, slack } from "./slack-auth.ts";

test("a market proxy resumed after response close cannot retain its snapshot", { timeout: 120_000 }, async context => {
  const directory = mkdtempSync(join(tmpdir(), "monyo-market-close-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  context.mock.method(Date, "now", () => authTime);
  const id = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
  const path = `/markets/${id}`;
  const date = new Date(authTime).toISOString();
  const market: Market = { id, question: "Will it snow?", criteria: "Snow at home", creatorId: "U123",
    excludedIds: [], jobDeclaration: "not-about-a-job", createdAt: date, closeAt: date, earlyClosed: false,
    settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {} };
  writeFileSync(join(directory, "state.json"), JSON.stringify({ ...emptyState(), markets: { [id]: market } }));
  writeFileSync(join(directory, "directory.json"), JSON.stringify({ version: 1, channel: "C123", updatedAt: date, memberIds: ["U123"] }));
  Object.assign(process.env, { PORT: "8080", SITE_ORIGIN: authOrigin, SLACK_WORKSPACE_URL: "https://fixture.slack.com/",
    SLACK_CLIENT_ID: slack.clientId, SLACK_CLIENT_SECRET: slack.clientSecret, SLACK_TEAM_ID: slack.teamId,
    SESSION_SECRET: authSecret, DATA_DIR: directory, MARKET_CHANNEL_ID: "C123" });
  registerNodeServer();
  await context.test("market request closes before the proxy runs", test => disconnect(test, path));
  await context.test("profile snapshot clears on disconnect and cannot be restored", test => disconnect(test, "/me"));
});

async function disconnect(context: TestContext, path: string) {
  const host = new URL(authOrigin).host;
  const cookie = signedCookies(authSecret, Date.now).sign(SESSION_COOKIE, { userId: "U123" }, 43_200).split(";")[0];
  const started = Promise.withResolvers<{ finished: Promise<void> }>();
  const server = createServer((_request, response) => {
    const requestContext = currentSiteRequest();
    const input = new NextRequest(authOrigin + path, { headers: { host, cookie } });
    assert.ok(requestContext);
    if (path === "/me")
      assert.deepEqual([proxy(input).status, requestContext.profile?.viewer], [200, "U123"]);
    const finished = once(response, "close").then(() => {
      assert.equal(requestContext.profile, undefined, "response close retained the profile snapshot");
      assert.equal(proxy(input).status, 204);
      assert.equal(requestContext.market, undefined, "proxy stored a market snapshot after response close");
      assert.equal(requestContext.profile, undefined, "proxy stored a profile snapshot after response close");
    });
    started.resolve({ finished });
  }).listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const socket = createConnection({ host: "127.0.0.1", port: address.port, signal: context.signal });
  context.after(() => { socket.destroy(); });
  socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nCookie: ${cookie}\r\n\r\n`);
  const { finished } = await started.promise;
  socket.destroy();
  await finished;
}
