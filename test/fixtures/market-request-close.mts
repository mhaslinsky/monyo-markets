import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import type { Market } from "@monyo-markets/contract";
import { SESSION_COOKIE, signedCookies } from "@monyo-markets/site-server";
import { NextRequest } from "next/server.js";
import { currentSiteRequest, registerNodeServer } from "../../apps/site/instrumentation-node.ts";
import { proxy } from "../../apps/site/proxy.ts";
import { authOrigin, authSecret, authTime, slack } from "./slack-auth.ts";

const requestedRoute = process.env.MONYO_TEST_CLOSE_ROUTE;
const label = requestedRoute === "results" || requestedRoute === "profile" ? requestedRoute : "market";
test(`a ${label} proxy resumed after response close cannot retain its snapshot`, { timeout: 120_000 }, async context => {
  const directory = mkdtempSync(join(tmpdir(), "monyo-market-close-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  context.mock.method(Date, "now", () => authTime);
  const id = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
  const path = label === "results" ? "/results" : label === "profile" ? "/me" : `/markets/${id}`;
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
  const host = new URL(authOrigin).host;
  const cookie = signedCookies(authSecret, Date.now).sign(SESSION_COOKIE, { userId: "U123" }, 43_200).split(";")[0];
  const started = Promise.withResolvers<{ finished: Promise<void> }>();
  const server = createServer((_request, response) => {
    const requestContext = currentSiteRequest();
    const checkProxy = () => proxy(new NextRequest(authOrigin + path, { headers: { host, cookie } }));
    if (label !== "market") {
      assert.equal(checkProxy().headers.get("x-middleware-next"), "1");
      assert.ok(requestContext?.[label], `the proxy stored the ${label} snapshot before response close`);
    }
    const finished = once(response, "close").then(() => {
      assert.ok(requestContext);
      assert.equal(requestContext[label], undefined, `the close handler retained the ${label} snapshot`);
      const result = checkProxy();
      assert.equal(requestContext[label], undefined, `the proxy stored a ${label} snapshot after response close`);
      assert.equal(result.status, 204);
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
});
