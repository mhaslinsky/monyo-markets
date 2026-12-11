import assert from "node:assert/strict";
import test from "node:test";
import { emptyState, parlayCriteria } from "@monyo-markets/contract";
import { actionCsrf, CREATE_COOKIE, createMarketRoute, parseCookies } from "@monyo-markets/site-server";

test("unchanged drafts replay and an edit can create with a fresh ID", async () => {
  const origin = "https://monyo.example";
  const secret = "fixture secret".repeat(4);
  const session = "fixture-session";
  const marketId = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
  const calls: string[] = [];
  const route = createMarketRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
    () => ({ value: emptyState(), fallback: false }), () => 1_765_000_000_000, async (_url, options) => {
      calls.push(JSON.parse(String(options?.body)).requestId);
      return calls.length < 3 ? Response.json({ kind: "refused", text: "Try again." }, { status: 422 })
        : Response.json({ kind: "created", marketId, announcementFailed: true, revision: 1 });
    });
  const send = (request: string, question: string) => route.submit({
    method: "POST", origin, fetchSite: "same-origin",
    body: new Request(origin + "/create/submit", { method: "POST", body: new URLSearchParams({
      csrf: actionCsrf(secret).token(session), request, question, criteria: "Official record",
      close: "2026-12-19T17:00", decide: "2026-12-20T17:00", marketKind: "binary", choices: "",
    }) }),
  }, session, "U123");
  const first = await send(route.requestToken(session), "Will it snow?");
  const draft = route.readDraft(session, parseCookies(String(first.headers["Set-Cookie"]).split(";")[0]).get(CREATE_COOKIE));
  assert.ok(draft?.request);
  await send(draft.request, "Will it snow?");
  const created = await send(draft.request, "Will it rain?");
  await send(draft.request, "Will it rain?");
  assert.equal(calls[1], calls[0]);
  assert.equal(calls[3], calls[2]);
  assert.notEqual(calls[2], calls[0]);
  assert.equal(created.headers.Location, `/markets/${marketId}`);
  assert.equal(created.status, 303);
  assert.match(String(created.headers["Set-Cookie"]), /__Secure-monyo-create-notice=/);
});

test("site create forwards a complete condition, omits an empty one, and rejects half a pair", async () => {
  const origin = "https://monyo.example";
  const secret = "fixture secret".repeat(4);
  const session = "fixture-session";
  const parent = "725a8f94-c0e7-4882-bd51-a7284eb8ddcb";
  const calls: Record<string, unknown>[] = [];
  const route = createMarketRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
    () => ({ value: emptyState(), fallback: false }), () => 1_765_000_000_000, async (_url, options) => {
      calls.push(JSON.parse(String(options?.body)));
      return Response.json({ kind: "refused", text: "Try again." }, { status: 422 });
    });
  const send = (request: string, fields: Record<string, string>) => route.submit({ method: "POST", origin, fetchSite: "same-origin",
    body: new Request(origin + "/create/submit", { method: "POST", body: new URLSearchParams({
      csrf: actionCsrf(secret).token(session), request, question: "Will the concert sell out?", criteria: "Official record",
      close: "2026-12-19T17:00", decide: "2026-12-20T17:00", marketKind: "binary", choices: "", ...fields,
    }) }),
  }, session, "U123");
  const draftOf = (response: Awaited<ReturnType<typeof send>>) =>
    route.readDraft(session, parseCookies(String(response.headers["Set-Cookie"]).split(";")[0]).get(CREATE_COOKIE));

  const response = await send(route.requestToken(session), { conditionMarketId: parent, conditionOutcome: "YES" });
  assert.equal(response.status, 303);
  assert.deepEqual(calls[0]?.condition, { marketId: parent, outcome: "YES" });
  const draft = draftOf(response);
  assert.equal(draft?.values.conditionMarketId, parent);
  assert.equal(draft.values.conditionOutcome, "YES");
  assert.ok(draft.request);
  await send(draft.request, { conditionMarketId: parent, conditionOutcome: "NO" });
  assert.deepEqual(calls[1]?.condition, { marketId: parent, outcome: "NO" });
  assert.notEqual(calls[1].requestId, calls[0].requestId);
  await send(draft.request, {});
  assert.equal(Object.hasOwn(calls[2], "condition"), false);
  const half = draftOf(await send(route.requestToken(session), { conditionMarketId: parent }));
  assert.equal(half?.notice, "Choose a condition market and outcome.");
  assert.equal(calls.length, 3);
});

test("site create signs and restores the parlay event and legs, separates edits from replays, and rejects mixed links", async () => {
  const origin = "https://monyo.example";
  const secret = "fixture secret".repeat(4);
  const session = "fixture-session";
  const legs = [
    { marketId: "725a8f94-c0e7-4882-bd51-a7284eb8ddcb", outcome: "YES" },
    { marketId: "725a8f94-c0e7-4882-bd51-a7284eb8ddcc", outcome: "Train" },
  ];
  const calls: Record<string, unknown>[] = [];
  const route = createMarketRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
    () => ({ value: emptyState(), fallback: false }), () => 1_765_000_000_000, async (_url, options) => {
      calls.push(JSON.parse(String(options?.body)));
      return Response.json({ kind: "refused", text: "Event not found." }, { status: 422 });
    });
  const send = (request: string, fields: Record<string, string>) => route.submit({ method: "POST", origin, fetchSite: "same-origin",
    body: new Request(origin + "/create/submit", { method: "POST", body: new URLSearchParams({
      csrf: actionCsrf(secret).token(session), request, question: "Will the concert sell out and the train win?",
      criteria: "Check the record.", close: "2026-12-19T17:00", decide: "2026-12-20T17:00", marketKind: "binary", choices: "", ...fields,
    }) }),
  }, session, "U123");
  const eventId = "725a8f94-c0e7-4882-bd51-a7284eb8ddcd";
  const fields = { eventId, legs: JSON.stringify(legs) };
  const refused = await send(route.requestToken(session), { ...fields, generatedQuestion: "on" });
  assert.equal(refused.status, 303);
  const draft = route.readDraft(session, parseCookies(String(refused.headers["Set-Cookie"]).split(";")[0]).get(CREATE_COOKIE));
  assert.deepEqual(draft?.values.legs, legs);
  assert.equal(draft?.values.eventId, eventId);
  assert.equal(draft?.notice, "Event not found.");
  assert.equal(draft?.generatedQuestion, true);
  assert.deepEqual(calls[0]?.legs, legs);
  assert.equal(calls[0]?.eventId, eventId);
  assert.equal(calls[0]?.criteria, parlayCriteria());
  assert.ok(draft?.request);
  await send(draft.request, fields);
  await send(draft.request, { ...fields, eventId: "725a8f94-c0e7-4882-bd51-a7284eb8ddce" });
  await send(draft.request, { eventId: "" });
  assert.equal(calls[1]?.requestId, calls[0]?.requestId);
  assert.notEqual(calls[2]?.requestId, calls[0]?.requestId);
  assert.equal(Object.hasOwn(calls[3], "legs"), false);
  assert.equal(Object.hasOwn(calls[3], "eventId"), false);
  assert.equal((await send(draft.request, { eventId: "invalid" })).status, 400);
  assert.equal((await send(draft.request, { ...fields, conditionPair: `${legs[0].marketId}:YES` })).status, 400);
  assert.equal(calls.length, 4);
});
