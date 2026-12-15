import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs, { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { openEngine } from "../src/engine/index.ts";
import { bankruptcyPartners } from "../src/engine/bankruptcy-partners.ts";
import { buyFee, buyFill, choiceBuyFill, choicePriceBasisPoints, choiceSellProceeds, parlayCriteria, parlayState, priceBasisPoints } from "@monyo-markets/contract";
import { settledResults } from "@monyo-markets/contract/results";
import { parlayOpeningGap } from "@monyo-markets/contract/pricing";
import { quoteMessage } from "../src/slack/slack-views.ts";
import type { EngineOptions } from "../src/engine/index.ts";
import { appendEconomy, bankruptcyEligibility, economyWeeks, emptyState, eventPage, flaggedTradeWindow, isKnownAuditEntry, linkState, marketHistory, parseState, planSettleNow, planTradeUndo, resolveFlair } from "@monyo-markets/contract";
import { leagueDeadline, leagueStandings, lobbyMarkets, LEAGUE_MARKET_REFUSAL } from "@monyo-markets/contract";
import { requestDigest } from "../src/actions/index.ts";
import { UnconfirmedSaveError } from "../src/storage/index.ts";
import type { MarketLink, State } from "@monyo-markets/contract";

const day = 86_400_000;
const start = Date.parse("2026-04-06T00:00:00Z");
const processCeiling = 20_000;

test("cosmetics flags default off and validate names and values", async () => {
  const { canSeeCosmetics } = await import("@monyo-markets/contract");
  const previous = { ...emptyState(), admins: ["UADMIN"], moderators: ["UMOD"] };
  const load = (featureFlags?: unknown) => parseState(Buffer.from(JSON.stringify({ ...previous, featureFlags })));
  assert.deepEqual(load(), previous);
  for (const invalid of [null, [], { cosmetics: "on" }, { unknown: "off" }]) {
    assert.throws(() => load(invalid), /Invalid state field: featureFlags/);
  }
  for (const [flags, expected] of [[{}, [false, false, false, false]], [{ cosmetics: "off" }, [false, false, false, false]],
    [{ cosmetics: "staff" }, [true, true, false, false]], [{ cosmetics: "everyone" }, [true, true, true, false]]] as const) {
    assert.deepEqual(["UADMIN", "UMOD", "UPLAYER", undefined].map(viewer => canSeeCosmetics(load(flags), viewer)), expected);
  }
});

test("only admins can set a feature flag in the engine", context => {
  const game = setup(context);
  game.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, source: "site", reason: "Grant role" }, "moderator");
  const change = { kind: "setFeatureFlag", flag: "cosmetics", value: "staff", reason: "Staff preview", source: "site" } as const;
  for (const viewer of ["UMOD", "UPLAYER"]) assert.throws(() => game.act(viewer, change, "change"), /Admin access required/);
  assert.throws(() => game.act("UADMIN", { ...change, reason: " " }, "change"), /Reason is required/);
  assert.equal(parseState(readFileSync(game.path)).featureFlags, undefined);
});

function setup(context: TestContext, config: Partial<EngineOptions> = {}, initialTime = start) {
  let now = initialTime;
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-engine-"));
  const options = { dataDir, now: () => now, adminIds: ["UADMIN"], buyFeeBasisPoints: 0, ...config };
  let engine = openEngine(options);
  const act: typeof engine.act = (...args) => engine.act(...args);
  const create = (creator = "OWNER", closeAt = now + day, condition?: MarketLink) =>
    act(creator, { kind: "create", question: "Will it rain?", criteria: "Official weather report", closeAt, decideAt: closeAt + day, condition });
  const createChoice = (choices?: string[]) => act("OWNER", {
    kind: "create", marketKind: "choice", choices, question: "What will the weather be?",
    criteria: "Official weather report", closeAt: now + day, decideAt: now + 2 * day,
  });
  const quote = (actor: string, marketId: string, amount: number, side = "YES", trade: "buy" | "sell" = "buy") =>
    act(actor, { kind: "quote", marketId, amount, side, trade });
  const confirm = (actor: string, quoteId: string, interactionId?: string) =>
    act(actor, { kind: "confirm", quoteId }, interactionId);
  const trade = (...args: Parameters<typeof quote>) => {
    const offered = quote(...args);
    const filled = confirm(args[0], offered.id);
    assert.equal(filled.kind, "filled");
    return filled.quote;
  };
  context.after(() => {
    engine[Symbol.dispose]();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return {
    act, create, createChoice, siteTrade: ((...args) => engine.siteTrade(...args)) as typeof engine.siteTrade, quote, confirm, trade, dataDir, options,
    readSiteManage: (...args: Parameters<typeof engine.readSiteManage>) => engine.readSiteManage(...args),
    checkCreate: (...args: Parameters<typeof engine.checkCreate>) => engine.checkCreate(...args),
    path: join(dataDir, "state.json"),
    balance: (actor: string) => act(actor, { kind: "balance" }).balance,
    market: (marketId: string) => act("OWNER", { kind: "market", marketId }),
    close: (marketId: string) => act("OWNER", { kind: "close", marketId }),
    resolve: (marketId: string, winner = "YES") => act("OWNER", { kind: "resolve", marketId, winner }),
    voidMarket: (marketId: string) => act("UADMIN", { kind: "void", marketId }),
    logEconomyWeek: (log: (line: string) => void) => engine.logEconomyWeek(log),
    saveFinalLeagues: () => engine.saveFinalLeagues(),
    setTime: (timestamp: number) => { now = timestamp; },
    stop: () => engine[Symbol.dispose](),
    restart: () => { engine[Symbol.dispose](); engine = openEngine(options); },
  };
}

test("buy fees round up, fit the balance at quote and confirm, and refresh a changed quote", context => {
  for (const [cost, fee] of [[1, 1], [10, 1], [49, 1], [50, 1], [51, 2], [100, 2], [250, 5], [1000, 20]])
    assert.deepEqual([buyFee(cost, 200), buyFee(cost, 0)], [fee, 0]);
  const game = setup(context);
  const { id } = game.create();
  const allIn = game.quote("ALICE", id, 900);
  const small = game.quote("ALICE", id, 1);
  game.act("UADMIN", { kind: "adjustBalance", playerId: "ALICE", delta: -100, reason: "Set starting balance", source: "slack" }, "balance");
  game.options.buyFeeBasisPoints = 200;
  game.restart();
  assert.throws(() => game.quote("ALICE", id, 900), { message: "Insufficient credits. Most you can buy with: 882." });
  assert.throws(() => game.confirm("ALICE", allIn.id), /Most you can buy with: 882/);
  const refreshed = game.confirm("ALICE", small.id);
  assert.deepEqual([refreshed.kind, refreshed.quote.credits, refreshed.quote.shares, refreshed.quote.fee], ["requoted", 1, small.shares, 1]);
  game.trade("ALICE", id, 882);
  assert.equal(game.balance("ALICE"), 0);
  assert.deepEqual(parseState(readFileSync(game.path)).economy?.slice(-2).map(({ kind, amount, fee }) => [kind, amount, fee]),
    [["buy", -882, undefined], ["buy", -18, true]]);
  game.voidMarket(id);
  assert.equal(game.balance("ALICE"), 900);
});

const eventFields = { eventKind: "event", name: "Finals", description: "", startsAt: start + day, endsAt: start + 2 * day } as const;

test("delete refunds like void and retains the market, trades, and one deletion audit", context => {
  const game = setup(context, { weeklyCreationLimit: 6 });
  const state = () => parseState(readFileSync(game.path));
  for (const phase of ["open", "resolved", "voided"]) {
    const marketId = game.create().id;
    const controlId = game.create().id;
    assert.equal(state().markets[marketId].deletedAt, undefined);
    for (const id of [marketId, controlId]) {
      game.trade(id === marketId ? "UALICE" : "UBOB", id, 100);
      if (phase === "resolved") { game.close(id); game.resolve(id); }
      if (phase === "voided") game.voidMarket(id);
    }
    if (phase === "resolved") game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: controlId,
      expectedSettlement: game.market(controlId).settlement }, "reopen-control");
    if (phase !== "voided") game.voidMarket(controlId);
    const action = { ...adminDetails, kind: "deleteMarket", marketId } as const;
    game.act("UADMIN", action, "delete");
    assert.equal(game.balance("UALICE"), game.balance("UBOB"));
    assert.throws(() => game.act("UADMIN", action, "delete-again"), /already deleted/);
    const saved = state();
    assert.deepEqual([saved.markets[marketId].deletedAt, saved.markets[marketId].deletedBy], [new Date(start).toISOString(), "UADMIN"]);
    assert.equal(saved.trades.filter(trade => trade.marketId === marketId).length, 1);
    const audit = saved.auditLog?.filter(isKnownAuditEntry).filter(entry => entry.action === "deleteMarket" && entry.subject === marketId);
    assert.deepEqual(audit?.map(({ reason, payout }) => [reason, payout]),
      [[action.reason.trim(), { playersPaid: phase === "voided" ? 0 : 1, totalCreditsPaid: phase === "voided" ? "0" : "100" }]]);
  }
});

test("state loads optional events and keeps only well-formed market event IDs", context => {
  const game = setup(context);
  const { id } = game.create();
  const saved = parseState(readFileSync(game.path));
  const load = (value: object) => parseState(Buffer.from(JSON.stringify(value)));
  const event = { id: "39d7dd56-8701-4b9f-82c9-d4c17aea9276", kind: "league", name: "🎉".repeat(60), description: "",
    startsAt: "2026-04-07T00:00:00.000Z", endsAt: "2026-04-08T00:00:00.000Z",
    createdBy: "UADMIN", createdAt: "2026-04-06T00:00:00.000Z", updatedAt: "2026-04-06T00:00:00.000Z", extra: true };
  assert.equal(load(saved).events, undefined);
  assert.deepEqual(load({ ...saved, events: { key: event } }).events, { key: event });
  for (const events of [null, [], { key: { ...event, description: "two\nlines" } }, { key: { ...event, name: "🎉".repeat(61) } },
    { key: { ...event, scoreDays: 29 } }, { key: { ...event, snapshot: { rows: [{ userId: "UADMIN", net: 0.5, settledBets: 1 }], markets: [], incomplete: false } } }]) {
    assert.throws(() => load({ ...saved, events }), { message: "Invalid state field: events" });
  }
  for (const [eventId, expected] of [[null, undefined], ["bad", undefined], [event.id, event.id]]) {
    assert.equal(load({ ...saved, markets: { [id]: { ...saved.markets[id], eventId } } }).markets[id].eventId, expected);
  }
  const legacy = load({ ...saved, events: { [event.id]: event }, markets: { [id]: { ...saved.markets[id], eventId: event.id } } });
  assert.equal(legacy.markets[id].eventId, undefined);
  assert.deepEqual(legacy.players, saved.players);
});

test("staff can manage events and link settled markets, with one audit per change", context => {
  const game = setup(context);
  const marketId = game.create().id;
  game.voidMarket(marketId);
  const create = { kind: "createEvent", ...eventFields } as const;
  const update = { ...eventFields, kind: "updateEvent", eventId: marketId } as const;
  const link = { kind: "setMarketEvent", marketId, eventId: null } as const;
  for (const action of [{ ...create, eventKind: "league" } as const, link]) assert.throws(() => game.act("UNEW", action), /Admin or moderator/);
  assert.equal(parseState(readFileSync(game.path)).players.UNEW, undefined);
  game.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "site" }, "grant");
  for (const fields of [{ name: " " }, { eventKind: "league", description: "🎉".repeat(281) } as const,
    { endsAt: 8_640_000_000_000_001 }, { startsAt: eventFields.endsAt }, { startsAt: 1.5 }]) {
    assert.throws(() => game.act("UMOD", { ...create, ...fields }), /Invalid event fields|valid date|after start/);
  }
  const created = game.act("UMOD", { ...create, name: " Finals " });
  const change = { ...update, eventId: created.id };
  assert.throws(() => game.act("UMOD", { ...change, description: " " }), /unchanged/);
  const league = game.act("UMOD", { ...create, eventKind: "league", name: "Season" });
  assert.throws(() => game.act("UMOD", { ...link, eventId: league.id }), { message: LEAGUE_MARKET_REFUSAL });
  assert.throws(() => game.checkCreate("UMOD", { ...parlayTerms, eventId: league.id }, "stale"), { message: LEAGUE_MARKET_REFUSAL });
  game.act("UMOD", { ...link, eventId: created.id });
  assert.throws(() => game.act("UMOD", { ...change, eventKind: "league" }), /Move attached markets/);
  game.setTime(eventFields.endsAt);
  assert.throws(() => game.act("UMOD", { ...change, eventKind: "league" }), /Kind is locked/);
  assert.throws(() => game.act("UMOD", { ...change, eventId: league.id, eventKind: "league", startsAt: eventFields.startsAt - 1 }), /only the end/);
  const ended = game.act("UMOD", { ...change, startsAt: eventFields.startsAt - 1, endsAt: eventFields.endsAt - 1 });
  assert.deepEqual([Date.parse(ended.startsAt), Date.parse(ended.endsAt)], [eventFields.startsAt - 1, eventFields.endsAt - 1]);
  assert.deepEqual([ended.id, ended.createdBy, ended.createdAt, ended.updatedAt], [created.id, "UMOD", created.createdAt, new Date(eventFields.endsAt).toISOString()]);
  assert.throws(() => game.act("UMOD", { ...link, eventId: marketId }), /Event not found/);
  assert.throws(() => game.act("UMOD", { ...link, eventId: created.id }), /unchanged/);
  assert.equal(Object.hasOwn(game.act("UMOD", link), "eventId"), false);
  assert.deepEqual(parseState(readFileSync(game.path)).auditLog?.slice(0, 4).map(entry => [entry.action, entry.subject]),
    [["setMarketEvent", marketId], ["updateEvent", created.id], ["setMarketEvent", marketId], ["createEvent", league.id]]);
});

test("players create events and edit only their own, while leagues and market moves stay staff-only", context => {
  const game = setup(context);
  const create = { kind: "createEvent", ...eventFields } as const;
  const event = game.act("UALICE", create, "alice-create");
  assert.equal(event.createdBy, "UALICE");
  assert.deepEqual(game.act("UALICE", create, "alice-create"), event);
  const update = { ...create, kind: "updateEvent", eventId: event.id } as const;
  assert.throws(() => game.act("UALICE", { ...create, eventKind: "league" }), /Admin or moderator/);
  assert.throws(() => game.act("UALICE", { ...update, eventKind: "league" }), /Admin or moderator/);
  assert.throws(() => game.act("UALICE", { kind: "setMarketEvent", marketId: game.create().id, eventId: event.id }), /Admin or moderator/);
  assert.throws(() => game.act("UBOB", { ...update, name: "Mine now" }), /Only the creator or staff/);
  assert.equal(game.act("UALICE", { ...update, name: "Semis" }).name, "Semis");
  const league = game.act("UADMIN", { ...create, eventKind: "league" });
  assert.throws(() => game.act("UALICE", { ...update, eventId: league.id }), /Admin or moderator/);
  const audit = parseState(readFileSync(game.path)).auditLog?.filter(entry => entry.subject === league.id || entry.subject === event.id);
  assert.deepEqual(audit?.map(entry => [entry.action, entry.adminId]), [["createEvent", "UADMIN"]]);
});

test("creation accepts upcoming events and mixed-event parlay legs, and preflights unavailable events", context => {
  const game = setup(context);
  const create = { kind: "create", question: "Will it rain?", criteria: "Official record", closeAt: start + 3 * day, decideAt: start + 4 * day } as const;
  const addEvent = (name: string) => game.act("UADMIN", { kind: "createEvent", ...eventFields, name }).id;
  const [eventId, otherEventId] = [addEvent("Finals"), addEvent("Season")];
  const first = game.act("OWNER", { ...create, eventId });
  const second = game.act("OWNER", { ...create, eventId: otherEventId });
  assert.equal(first.eventId, eventId);
  const parlay = { ...create, legs: [{ marketId: first.id, outcome: "YES" }, { marketId: second.id, outcome: "NO" }] };
  const combo = game.act("UPARLAY", { ...parlay, eventId: otherEventId });
  game.trade("UALICE", combo.id, 10);
  const badges = parseState(readFileSync(game.path)).players.UALICE.eventBadges;
  assert.deepEqual([combo.eventId, badges?.map(badge => badge.eventId)], [otherEventId, [otherEventId, eventId]]);
  assert.throws(() => game.checkCreate("OWNER", { ...parlay, eventId: first.id }, "unknown"), /Event not found/);
  game.setTime(eventFields.endsAt);
  assert.throws(() => game.checkCreate("OWNER", { ...create, eventId }, "ended"), /Event has ended/);
});

test("creator and staff can update a market note until settlement", context => {
  const game = setup(context);
  const { id: marketId } = game.create("UOWNER");
  let sequence = 0;
  const setNote = (actorId: string, text: string) => game.act(actorId, { kind: "setMarketNote", marketId, text }, `note-${++sequence}`);
  const read = () => parseState(readFileSync(game.path));
  const initial = read();
  const first = { text: "Rain confirmed", at: new Date(start).toISOString() };
  assert.deepEqual(setNote("UOWNER", "  Rain confirmed  ").note, first);
  assert.deepEqual(read().auditLog, initial.auditLog);
  assert.throws(() => setNote("UOTHER", "No rain"), /Only the creator or staff/);
  assert.throws(() => setNote("UOWNER", "Rain ".repeat(30)), /up to 140 characters/);
  assert.throws(() => setNote("UOWNER", "Rain today\nSnow tomorrow"), /one line/);
  game.act("UOWNER", { kind: "close", marketId });
  game.setTime(start + 1000);
  const replacement = { text: "Two reports now", at: new Date(start + 1000).toISOString() };
  assert.deepEqual(setNote("UADMIN", replacement.text).note, replacement);
  const saved = read();
  assert.equal(saved.auditLog?.[0].action, "setMarketNote");
  assert.deepEqual(saved.players, initial.players);
  assert.equal(setNote("UOWNER", " ").note, undefined);
  assert.equal(Object.hasOwn(read().markets[marketId], "note"), false);
  setNote("UOWNER", first.text);
  game.act("UOWNER", { kind: "resolve", marketId, winner: "YES" });
  assert.throws(() => setNote("UADMIN", "Too late"), /settled/);
  assert.equal(read().markets[marketId].note?.text, first.text);
});

test("conditional creation validates the link and market edits preserve exclusions and expire quotes", context => {
  const game = setup(context);
  const terms = { kind: "create", question: "Will the storm reach Boston?", criteria: "Official report",
    closeAt: start + day, decideAt: start + 2 * day } as const;
  const parent = game.act("UOWNER", { ...terms, marketKind: "choice", choices: ["Rain", "Snow"], excludedIds: ["UALICE", "UCREATOR"] });
  const create = (marketId: string, outcome = "Rain", decideAt = terms.decideAt) =>
    game.act("UCREATOR", { ...terms, decideAt, condition: { marketId, outcome }, excludedIds: ["UALICE", "UBOB"] });
  const child = create(parent.id);
  assert.deepEqual(child.excludedIds, ["UALICE", "UBOB", "UCREATOR"]);
  assert.throws(() => create(child.id), /already has a condition/);
  assert.throws(() => create(parent.id, "Sunny"), /Condition outcome/);
  assert.throws(() => create(parent.id, "Rain", terms.decideAt - 1), /at or after.*condition market/);
  const pending = game.quote("UDAN", child.id, 100);
  game.act("UADMIN", { ...adminDetails, kind: "editMarket", marketId: parent.id, criteria: "Boston Logan weather station", excludedIds: ["UCREATOR"] }, "edit-parent");
  assert.throws(() => game.confirm("UDAN", pending.id), /This quote was already used or has expired/);
  assert.deepEqual(game.act("UCREATOR", { kind: "exclude", marketId: child.id, excludedIds: [] }).excludedIds, ["UCREATOR"]);
  game.act("UADMIN", { ...adminDetails, kind: "editMarket", marketId: child.id, excludedIds: ["UALICE"] }, "edit-exclusions");
  assert.deepEqual(parseState(readFileSync(game.path)).markets[child.id].excludedIds, ["UALICE", "UCREATOR"]);
  assert.throws(() => game.quote("UCREATOR", child.id, 100), /can't bet/);
  game.act("UOWNER", { kind: "close", marketId: parent.id });
  assert.throws(() => create(parent.id), /must be open/);
  assert.throws(() => create("342443fa-764e-491a-9577-14cc333469e3"), /Condition market not found/);
});

for (const settle of ["resolve", "void"] as const) test(`a parent ${settle} that fails the condition refunds the dependent once`, context => {
  const game = setup(context);
  const parent = game.create("UOWNER");
  const child = game.create("UBOB", undefined, { marketId: parent.id, outcome: "YES" });
  assert(child.condition);
  game.trade("UALICE", child.id, 100);
  const resolveChild = () => game.act("UBOB", { kind: "resolve", marketId: child.id, winner: "YES" });
  if (settle === "resolve") game.act("UBOB", { kind: "close", marketId: child.id });
  assert.throws(resolveChild, /Waiting/);
  const state = () => parseState(readFileSync(game.path));
  assert.equal(linkState(child.condition, {}), "voided");
  assert.equal(linkState(child.condition, state().markets), "pending");
  game.act("UOWNER", { kind: "close", marketId: parent.id });
  const action = settle === "resolve" ? { kind: settle, marketId: parent.id, winner: "NO" } : { kind: settle, marketId: parent.id };
  const actorId = settle === "resolve" ? "UOWNER" : "UADMIN";
  const source = settle === "resolve" ? "slack" : "site";
  const revision = state().revision;
  const apply = () => game.act(actorId, action, "settle-parent", source === "site" ? "digest" : undefined);
  assert.deepEqual(apply(), apply());
  const saved = state();
  assert.equal(saved.revision, (revision ?? 0) + 1);
  assert.equal(linkState(child.condition, saved.markets), settle === "resolve" ? "missed" : "voided");
  assert.equal(game.balance("UALICE"), 1000);
  assert.throws(resolveChild, /Condition failed/);
  assert.deepEqual(saved.markets[child.id].settlement, { status: "voided", settledAt: child.createdAt, voidCause: "condition" });
  const entries = saved.auditLog?.filter(isKnownAuditEntry).filter(entry => entry.subject === child.id && entry.action === "void");
  assert.deepEqual(entries?.map(({ adminId, source, requestId, reason, payout }) => ({ adminId, source, requestId, reason, payout })),
    [{ adminId: actorId, source, requestId: "settle-parent", reason: `Condition not met (${parent.id})`, payout: { playersPaid: 1, totalCreditsPaid: "100" } }]);
});

test("a corrected parent result claws back a resolved dependent's payout", context => {
  const game = setup(context);
  const parent = game.create("UOWNER");
  const condition = { marketId: parent.id, outcome: "YES" };
  const child = game.create("UBOB", undefined, condition);
  const { shares } = game.trade("UALICE", child.id, 100);
  game.act("UOWNER", { kind: "close", marketId: parent.id });
  game.act("UBOB", { kind: "close", marketId: child.id });
  const resolve = (marketId: string, winner: string) => game.act("UADMIN", { kind: "resolve", marketId, winner });
  const { settlement: expectedSettlement } = resolve(parent.id, "YES");
  assert.equal(linkState(condition, parseState(readFileSync(game.path)).markets), "met");
  resolve(child.id, "YES");
  assert.equal(game.balance("UALICE"), 900 + shares);
  game.act("UADMIN", { kind: "reopenMarket", marketId: parent.id, expectedSettlement,
    reason: "Official report corrected", source: "slack" }, "correct-result");
  resolve(parent.id, "NO");
  assert.equal(game.balance("UALICE"), 1000);
  assert.equal(game.market(child.id).settlement?.status, "voided");
});

const parlayTerms = { kind: "create", question: "Rain and a delayed train?", criteria: "Official reports",
  closeAt: start + day, decideAt: start + 2 * day } as const;

test("event buys earn one permanent badge and old trades backfill once", context => {
  const game = setup(context);
  const event = game.act("UADMIN", { kind: "createEvent", ...eventFields });
  const market = game.act("OWNER", { ...parlayTerms, eventId: event.id });
  const read = () => parseState(readFileSync(game.path));
  const expected = [{ eventId: event.id, eventName: event.name, awardedAt: market.createdAt }];
  game.trade("UALICE", market.id, 10);
  assert.deepEqual(read().players.UALICE.eventBadges, expected);
  game.trade("UALICE", market.id, 10);
  game.voidMarket(market.id);
  const legacy = read();
  assert.deepEqual(legacy.players.UALICE.eventBadges, expected);
  delete legacy.players.UALICE.eventBadges;
  delete legacy.eventBadgesBackfilled;
  writeFileSync(game.path, JSON.stringify(legacy));
  game.restart();
  const saved = readFileSync(game.path);
  assert.deepEqual(parseState(saved).players.UALICE.eventBadges, expected);
  game.restart();
  assert.deepEqual(readFileSync(game.path), saved);
});

test("event page lists open markets oldest first", context => {
  const game = setup(context);
  const event = game.act("UADMIN", { kind: "createEvent", ...eventFields });
  const ids = [1, 2, 3].map(step => (game.setTime(start + step), game.act("OWNER", { ...parlayTerms, eventId: event.id }).id));
  const state = parseState(readFileSync(game.path));
  const page = eventPage(state, state.events![event.id], lobbyMarkets(state, start + 4), start + 4, id => id);
  assert.deepEqual(page.open.map(entry => entry.market.id), ids);
});

test("league scores trades by placement time and saves the deadline result once", context => {
  const game = setup(context, { buyFeeBasisPoints: 200, unsettledLimit: 12 }, start - 1);
  const endsAt = start + day;
  const league = game.act("UADMIN", { kind: "createEvent", ...eventFields, startsAt: start, endsAt, eventKind: "league", scoreDays: 14 });
  const deadline = leagueDeadline(league);
  const [market, refund, reopened, deleted, onDeadline, late, untraded] = Array.from({ length: 7 }, () => game.create("UOWNER", endsAt + 1).id);
  const choice = game.act("UOWNER", { ...parlayTerms, closeAt: endsAt - 1, marketKind: "choice", choices: ["Rain", "Clear"] }).id;
  const parlay = game.act("UPARLAY", { ...parlayTerms, closeAt: endsAt - 1, decideAt: endsAt + day + 1,
    legs: [market, choice].map((id, index) => ({ marketId: id, outcome: index ? "Rain" : "YES" })) }).id;
  const conditional = game.act("UOWNER", { ...parlayTerms, closeAt: endsAt - 1, condition: { marketId: choice, outcome: "Rain" } }).id;
  const state = () => parseState(readFileSync(game.path));
  const score = (now: number) => { const saved = state(); return leagueStandings(saved, saved.events![league.id], now); };
  const settle = (id: string, winner = "YES") => {
    if (game.market(id).status === "open") game.act("UOWNER", { kind: "close", marketId: id });
    return game.act("UOWNER", { kind: "resolve", marketId: id, winner }).settlement;
  };
  const reopen = (id: string, expectedSettlement: State["markets"][string]["settlement"]) =>
    game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: id, expectedSettlement }, id);
  const preseason = game.trade("UWIN", market, 100);
  game.setTime(start);
  const redemption = game.trade("UWIN", market, 10, "NO");
  assert.ok(redemption.redeemed && redemption.fee);
  const sale = game.trade("UWIN", market, 20, "YES", "sell");
  game.trade("UWIN", parlay, 80);
  game.trade("UWIN", conditional, 9);
  game.trade("UWIN", choice, 20, "Rain");
  for (const id of [refund, reopened, deleted, onDeadline, late]) game.trade("UOTHER", id, 1);
  game.trade("UTIEA", market, 40, "NO");
  game.trade("UTIEB", market, 40, "NO");
  game.trade("UTAIL", market, 80, "NO");
  game.voidMarket(refund);
  reopen(reopened, settle(reopened));
  game.act("UADMIN", { ...adminDetails, kind: "deleteMarket", marketId: deleted }, "deleted");
  settle(untraded);
  game.setTime(endsAt);
  const after = game.trade("UWIN", market, 5);
  settle(choice, "Rain");
  settle(conditional);
  const settled = settle(market);
  const closed = score(endsAt);
  assert.equal(closed.phase, "closed");
  assert.equal(state().players.UWIN.eventBadges, undefined);
  assert.deepEqual(new Set(closed.pendingMarketIds), new Set([reopened, onDeadline, late]));
  assert.deepEqual(new Set(closed.countedMarketIds), new Set([market, parlay, conditional, choice]));
  const allNet = [market, parlay, conditional, choice].reduce((total, id) => total + state().markets[id].positions.UWIN.netCredits, 0);
  assert.deepEqual(closed.rows.map(({ userId, net: credits, rank, settledBets }) => [userId, credits, rank, settledBets]), [
    ["UWIN", allNet - preseason.shares + preseason.credits + preseason.fee! - after.shares + after.credits + after.fee!, 1, 4],
    ["UTIEA", -41, 2, 1], ["UTIEB", -41, 2, 1], ["UTAIL", -82, 4, 1],
  ]);
  const all = leagueStandings(state(), { ...league, startsAt: new Date(start - 1).toISOString(), endsAt: new Date(endsAt + 1).toISOString() }, endsAt);
  assert.equal(all.rows.find(row => row.userId === "UWIN")?.net, allNet);
  assert.equal(sale.shares, 20);
  game.setTime(deadline - 1);
  settle(onDeadline);
  const boundary = state();
  boundary.markets[onDeadline].settlement!.settledAt = new Date(deadline).toISOString();
  assert.ok(leagueStandings(boundary, league, deadline).countedMarketIds.includes(onDeadline));
  game.setTime(deadline + 1);
  const final = score(deadline + 1);
  assert.deepEqual(new Set(final.countedMarketIds), new Set([market, parlay, conditional, choice, onDeadline]));
  assert.equal(state().events![league.id].snapshot, undefined);
  const trophies = () => ["UWIN", "UTIEA", "UTIEB", "UTAIL"].map(id => state().players[id].trophies);
  assert.deepEqual(trophies(), [undefined, undefined, undefined, undefined]);
  const revision = state().revision!;
  reopen(market, settled);
  assert.deepEqual([state().revision, state().events![league.id].snapshot], [revision + 1, final.snapshot]);
  const expected = [1, 3, 3].map(place => [{ leagueId: league.id, leagueName: league.name, place, awardedAt: new Date(deadline + 1).toISOString() }]);
  assert.deepEqual(trophies(), [...expected, undefined]);
  const saved = readFileSync(game.path);
  game.saveFinalLeagues();
  assert.deepEqual(readFileSync(game.path), saved);
  settle(late);
  assert.ok(!leagueStandings(state(), league, deadline + 1).countedMarketIds.includes(late));
  game.restart();
  assert.deepEqual(trophies(), [...expected, undefined]);
  assert.deepEqual(score(deadline + 1), final);
  assert.throws(() => game.act("UADMIN", { kind: "updateEvent", eventId: league.id, ...eventFields,
    eventKind: "league", startsAt: start, endsAt: endsAt + day }), /Final league dates/);
});

test("league weeks follow Eastern time across daylight saving", () => {
  const league = { ...eventFields, id: "spring", kind: "league" as const, createdBy: "UADMIN",
    startsAt: "2027-03-07T15:00:00.000Z", endsAt: "2027-03-21T14:00:00.000Z",
    createdAt: "2027-03-01T15:00:00.000Z", updatedAt: "2027-03-01T15:00:00.000Z" };
  const season = (at: string) => eventPage(emptyState(), league, [], Date.parse(at), id => id).league?.season;
  assert.equal(season("2027-03-07T14:59:59Z")?.label, "Preseason");
  assert.equal(season("2027-03-14T13:59:59Z")?.label, "Week 1 of 2");
  assert.equal(season("2027-03-14T14:00:00Z")?.label, "Week 2 of 2");
  assert.equal(season(league.endsAt)?.label, "Closed, 0 markets to settle");
  assert.equal(season(new Date(leagueDeadline(league)).toISOString())?.label, "Final");
  const winter = { ...league, startsAt: "2027-02-28T15:00:00.000Z" };
  const segments = eventPage(emptyState(), winter, [], Date.parse(winter.startsAt), id => id).league?.season.segments;
  assert.deepEqual(segments?.flatMap(segment => segment.months), ["Feb", "Mar"]);
  const fall = { ...league, startsAt: "2027-10-31T05:30:00.000Z", endsAt: "2027-11-14T06:30:00.000Z" };
  const fallWeek = (at: string) => eventPage(emptyState(), fall, [], Date.parse(at), id => id).league?.season.label;
  assert.equal(fallWeek("2027-11-07T05:30:00Z"), "Week 2 of 2");
  assert.equal(fallWeek("2027-11-07T06:00:00Z"), "Week 2 of 2");
});

for (const { outcomes, derived, winner } of [
  { outcomes: ["NO", "YES"], derived: ["no", "no"], winner: "NO" },
  { outcomes: ["NO", "void"], derived: ["no", "no"], winner: "NO" },
  { outcomes: ["YES", "NO"], derived: ["pending", "yes"], winner: "YES" },
  { outcomes: ["void", "NO"], derived: ["voided", "voided"], winner: null },
  { outcomes: ["void", "YES"], derived: ["voided", "no"], winner: null },
]) test(`parlay legs ${outcomes.join(", ")} settle and reload`, context => {
  const game = setup(context);
  const first = game.create("UOWNER");
  const second = game.create("UOWNER");
  const resolve = (marketId: string, winner: string) => game.act("UOWNER", { kind: "resolve", marketId, winner });
  const legs = [{ marketId: first.id, outcome: "YES" }, { marketId: second.id, outcome: "NO" }];
  const parlay = game.act("UPARLAY", { ...parlayTerms, legs });
  const shares = game.trade("UALICE", parlay.id, 100, winner ?? "YES").shares;
  const state = () => parseState(readFileSync(game.path));
  assert.throws(() => game.act("UADMIN", { ...adminDetails, kind: "deleteMarket", marketId: first.id }, "delete-leg"),
    { message: `Unsettled parlay: "${parlay.question}"` });
  assert.equal(parlayState(legs, state().markets), "pending");
  for (const [index, leg] of legs.entries()) {
    const outcome = outcomes[index];
    const before = state().revision!;
    if (outcome === "void") game.voidMarket(leg.marketId);
    else { game.act("UOWNER", { kind: "close", marketId: leg.marketId }); resolve(leg.marketId, outcome); }
    assert.equal(state().revision, before + (outcome === "void" ? 1 : 2));
    assert.equal(parlayState(legs, state().markets), derived[index]);
    assert.equal(game.balance("UALICE"), derived[index] === "pending" ? 900 : winner ? 900 + shares : 1000);
  }
  game.restart();
  assert.deepEqual(game.market(parlay.id).settlement, winner
    ? { status: "resolved", winner, settledAt: parlay.createdAt }
    : { status: "voided", settledAt: parlay.createdAt });
  assert.equal(state().auditLog?.filter(entry => entry.subject === parlay.id).length, 1);
  if (!winner) {
    const [before] = economyWeeks(state(), start, 1);
    game.act("UADMIN", { ...adminDetails, kind: "deleteMarket", marketId: parlay.id }, "delete-voided-parlay");
    assert.equal(before.settledParlays, 1);
    assert.deepEqual(economyWeeks(state(), start, 1), [{ ...before, settledParlays: 0 }]);
  }
  if (derived[0] !== "pending" || !winner) return;
  assert.equal(settledResults(state(), "UALICE", start, assert.fail).results.find(result => result.market.id === parlay.id)?.badge, "upset");
  assert.throws(() => game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: parlay.id,
    expectedSettlement: game.market(parlay.id).settlement }, "reopen-parlay"), /through its legs/);
  const reopen = { ...adminDetails, kind: "reopenMarket", marketId: second.id, expectedSettlement: game.market(second.id).settlement } as const;
  game.act("UADMIN", reopen, "site:reopenMarket:leg", "digest");
  assert.deepEqual(game.readSiteManage("UADMIN", "site:reopenMarket:leg", "digest"), { announcementFailed: false });
  const reversal = state().auditLog?.filter(isKnownAuditEntry).find(entry => entry.subject === parlay.id && entry.action === "reopenMarket");
  assert(reversal && reversal.reason?.includes(second.id));
  assert.deepEqual(reversal.bankruptPlayers, []);
  assert.equal(reversal.payout, undefined);
  const reopenedAt = state().markets[parlay.id].lastReopenedSettlementAt;
  assert.equal(game.market(parlay.id).status, "closed");
  assert.equal(game.balance("UALICE"), 900);
  resolve(second.id, "NO");
  assert.equal(game.balance("UALICE"), 900 + shares);
  assert.notEqual(game.market(parlay.id).settlement?.settledAt, reopenedAt);
});

test("parlay fills, Slack quotes and undo use the opening odds", context => {
  const game = setup(context);
  const legs = Array.from({ length: 3 }, () => ({ marketId: game.create("OWNER").id, outcome: "YES" }));
  const parlay = game.act("UPARLAY", { ...parlayTerms, legs });
  assert.deepEqual([parlay.openingGap, parlay.priceBasisPoints.YES, parlay.liquidity], [-1946, 1250, 1000]);
  assert.match(quoteMessage(parlay, game.quote("UBOB", parlay.id, 50, "NO")).text, /87\.5% → 88\.1%/);
  assert.equal(game.trade("UBOB", parlay.id, 50).shares, 343);
  game.setTime(start + 1);
  game.act("UADMIN", { kind: "undoTrades", marketId: parlay.id, startAt: parlay.createdAt, endAt: parlay.createdAt });
  assert.deepEqual(game.market(parlay.id).priceBasisPoints, parlay.priceBasisPoints);
});

test("boot only seeds open untraded parlays and preserves a stored zero", context => {
  const game = setup(context);
  const [first, second] = [game.create("OWNER"), game.createChoice(["East", "West"])];
  game.trade("UBOB", first.id, 917);
  game.trade("UALICE", second.id, 288, "West");
  const input = { ...parlayTerms, legs: [{ marketId: first.id, outcome: "YES" }, { marketId: second.id, outcome: "West" }] };
  const [open, traded, closed, zero] = ["UOPEN", "UTRADED", "UCLOSED", "UZERO"].map(creator => game.act(creator, input));
  game.trade("UBOB", traded.id, 1, "NO");
  game.setTime(start + 1);
  game.act("UADMIN", { kind: "undoTrades", marketId: traded.id, startAt: traded.createdAt, endAt: traded.createdAt });
  const saved = parseState(readFileSync(game.path));
  for (const market of [open, traded, closed]) Reflect.deleteProperty(saved.markets[market.id], "openingGap");
  saved.markets[traded.id].positions = {};
  saved.markets[closed.id].earlyClosed = true;
  writeFileSync(game.path, JSON.stringify(saved));
  game.restart();
  assert.deepEqual([zero.openingGap, ...[open, traded, closed].map(market => game.market(market.id).openingGap)], [0, 0, undefined, undefined]);
  game.trade("UBOB", first.id, 25, "NO");
  game.restart();
  assert.deepEqual([open, zero].map(market => game.market(market.id).openingGap), [0, 0]);
});

test("parlay creation validates legs and dates, including choice outcomes, and keeps inherited exclusions", context => {
  const game = setup(context);
  const parent = game.act("OWNER", { ...parlayTerms, excludedIds: ["UALICE"] });
  const choice = game.act("UOTHER", { ...parlayTerms, marketKind: "choice", choices: ["East", "West"], excludedIds: ["UBOB"] });
  game.trade("UBOB", parent.id, 100);
  game.trade("UALICE", choice.id, 100, "West");
  const legs = [{ marketId: parent.id, outcome: "NO" }, { marketId: choice.id, outcome: "West" }];
  const input = { ...parlayTerms, legs };
  const parlay = game.act("UPARLAY", input);
  assert.equal(parlay.priceBasisPoints.YES, 2477);
  assert.equal(priceBasisPoints(parlayOpeningGap([3000, 3000, 3000, 3000], 1000), 1000), 100);
  const conditional = game.create("UCOND", undefined, legs[0]);
  assert.equal(parlay.criteria, parlayCriteria());
  assert.deepEqual(parlay.excludedIds, ["UALICE", "UBOB"]);
  assert.throws(() => game.create("UCOND", undefined, { marketId: parlay.id, outcome: "YES" }), /condition market/);
  for (const [changes, refusal] of [
    [{ legs: [legs[0], legs[0]] }, /different markets/],
    [{ legs: [legs[0], { ...legs[1], outcome: "YES" }] }, /Select a choice/],
    [{ legs: [legs[0], { marketId: conditional.id, outcome: "YES" }] }, /can't be conditional/],
    [{ legs: [legs[0], { marketId: parlay.id, outcome: "YES" }] }, /or parlays/],
    [{ condition: legs[0] }, /can't have a condition/],
    [{ marketKind: "choice", choices: ["East", "West"] }, /must be binary/],
    [{ closeAt: parlayTerms.closeAt + 1 }, /earliest leg/],
    [{ decideAt: parlayTerms.decideAt - 1 }, /latest leg/],
  ] as const) assert.throws(() => game.act("UCREATOR", { ...input, ...changes, choices: "choices" in changes ? [...changes.choices] : undefined }), refusal);
  const saved = parseState(readFileSync(game.path));
  const invalidMarkets = { ...saved.markets, [parent.id]: { ...saved.markets[parent.id], openingGap: 0 } };
  assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...saved, markets: invalidMarkets }))), /Invalid state field: markets/);
  for (const malformed of [[legs[0]], [legs[0], legs[0]], [legs[0], { ...legs[1], winner: "West" }], "Rain and West"]) {
    assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...saved, markets: { ...saved.markets,
      [parlay.id]: { ...saved.markets[parlay.id], legs: malformed } } }))), /Invalid state field: markets/);
  }
  const edit = (marketId: string, changes: { closeAt?: number; decideAt?: number; criteria?: string; excludedIds?: string[] }) =>
    game.act("UADMIN", { ...adminDetails, kind: "editMarket", marketId, ...changes }, `edit-${marketId}-${JSON.stringify(changes)}`);
  const quote = game.quote("UDAN", parlay.id, 100);
  edit(choice.id, { criteria: "Official route map", excludedIds: ["UBOB", "UDAN"] });
  assert.throws(() => game.confirm("UDAN", quote.id), /expired/);
  assert.throws(() => game.quote("UDAN", parlay.id, 100), /can't bet/);
  assert.deepEqual(edit(parlay.id, { excludedIds: [] }).excludedIds, ["UALICE", "UBOB", "UDAN"]);
  assert.throws(() => edit(parlay.id, { closeAt: parlayTerms.closeAt + 1 }), /earliest leg/);
  assert.throws(() => edit(parlay.id, { decideAt: parlayTerms.decideAt - 1 }), /latest leg/);
  assert.throws(() => edit(parlay.id, { criteria: "Different terms" }), /criteria are fixed/);
  const clampQuote = game.quote("UEVE", parlay.id, 100);
  edit(parent.id, { closeAt: parlayTerms.closeAt - 1000 });
  edit(parent.id, { closeAt: parlayTerms.closeAt });
  assert.equal(Date.parse(game.market(parlay.id).closeAt), parlayTerms.closeAt - 1000);
  assert.throws(() => game.confirm("UEVE", clampQuote.id), /expired/);
  game.trade("OWNER", parlay.id, 100);
  game.trade("UPARLAY", parlay.id, 100);
  game.act("UADMIN", { ...adminDetails, kind: "close", marketId: parent.id }, "staff-close-leg");
  assert.equal(game.market(parlay.id).status, "closed");
  assert.equal(game.market(conditional.id).status, "open");
  assert.throws(() => edit(parlay.id, { closeAt: parlayTerms.closeAt }), /after a leg closes/);
  assert.throws(() => game.act("UCREATOR", input), /must be open/);
  assert.throws(() => game.resolve(parent.id), /bet on a linked market/);
  assert.throws(() => game.act("UPARLAY", { kind: "resolve", marketId: parlay.id, winner: "YES" }), /settle from their legs/);
  game.voidMarket(parlay.id);
  assert.equal(game.market(parlay.id).status, "voided");
});

test("shop buys and equips are refused with cosmetics off or limited to staff", context => {
  const item = { id: "blue-name", kind: "nameColor", color: "blue", label: "Blue name", price: 75 } as const;
  const game = setup(context, { shopCatalog: [item] });
  const buy = { kind: "shopBuy", itemId: item.id, expectedPrice: item.price } as const;
  const equip = { kind: "equip", slot: "nameColor", itemId: null } as const;
  for (const value of ["staff", "off"] as const) {
    game.act("UADMIN", { kind: "setFeatureFlag", flag: "cosmetics", value, reason: "Test visibility", source: "site" }, value);
    const before = readFileSync(game.path);
    assert.throws(() => game.act("UALICE", buy, "site:shopBuy:request", requestDigest("UALICE", buy)), /^Error: Shop unavailable\.$/);
    assert.throws(() => game.act("UALICE", equip), /^Error: Shop unavailable\.$/);
    assert.deepEqual(readFileSync(game.path), before);
  }
});

test("shop spend counts across month end and purchased cosmetics survive both resets", context => {
  const purchaseAt = Date.parse("2026-04-30T23:00:00-04:00");
  const item = { id: "blue-name", kind: "nameColor", color: "blue", label: "Blue name", price: 975 } as const;
  const frame = { id: "gold-ring", kind: "frame", frame: "gold", label: "Gold Ring", price: 50 } as const;
  const catalog = [item, frame];
  const game = setup(context, { shopCatalog: catalog, allowanceAmount: 0 }, purchaseAt);
  game.act("UADMIN", { kind: "setFeatureFlag", flag: "cosmetics", value: "everyone", reason: "Open shop", source: "site" }, "open-shop");
  const buy = (itemId: string, expectedPrice: number) => {
    const action = { kind: "shopBuy", itemId, expectedPrice } as const;
    return game.act("UALICE", action, `site:shopBuy:${itemId}-request`, requestDigest("UALICE", action));
  };
  const equip = (itemId: string | null, slot: "nameColor" | "frame" = "nameColor") =>
    game.act("UALICE", { kind: "equip", slot, itemId }, "equip-request");
  assert.throws(() => equip(item.id), /owned item/);
  assert.deepEqual(buy(item.id, item.price), { itemId: item.id, price: 975, balance: 25 });
  assert.throws(() => buy(frame.id, frame.price), /Insufficient credits/);
  assert.throws(() => equip(item.id, "frame"), /owned item/);
  equip(item.id);
  const equipped = readFileSync(game.path);
  equip(item.id);
  assert.deepEqual(readFileSync(game.path), equipped);
  equip(null);
  assert.deepEqual(resolveFlair(game.act("UALICE", { kind: "balance" }), catalog), {});
  equip(item.id);
  game.setTime(purchaseAt + day);
  assert.throws(() => game.act("UALICE", { kind: "bankrupt" }), /Recent shop spending/);
  game.setTime(purchaseAt + 30 * day);
  const bankrupt = game.act("UALICE", { kind: "bankrupt" });
  const reset = game.act("UADMIN", { kind: "resetPlayer", playerId: "UALICE", source: "slack", reason: "Reset account" }, "reset-request");
  for (const player of [bankrupt, reset]) {
    assert.deepEqual(player.owned, [item.id]);
    assert.deepEqual(resolveFlair(player, catalog), { nameColor: item });
  }
  assert.equal(parseState(readFileSync(game.path)).interactions["equip-request"], undefined);
});

test("a recent shop refund cannot qualify a player above the bankruptcy limit", () => {
  const state = emptyState();
  const player = { balance: 60, allowancePeriodStart: start, bankruptcyCount: 0, bankruptcyMonth: null };
  appendEconomy(state, { at: new Date(start - day).toISOString(), kind: "shop", amount: 20, userId: "UALICE", itemId: "retired-title" });
  assert.deepEqual(bankruptcyEligibility(state, "UALICE", player, start), { reason: "Balance is above the bankruptcy limit" });
});

test("saved cosmetics load after a catalog edit and refunds reduce net shop spend", context => {
  const game = setup(context);
  game.balance("UALICE");
  const state = parseState(readFileSync(game.path));
  assert.equal(state.players.UALICE.owned, undefined);
  const player = state.players.UALICE;
  Object.assign(player, { balance: 25, owned: ["retired-title"], equipped: { title: "retired-title" } });
  const entry = { at: new Date(start).toISOString(), kind: "shop", userId: "UALICE", itemId: "retired-title" } as const;
  appendEconomy(state, { ...entry, amount: -35 });
  appendEconomy(state, { ...entry, amount: 15 });
  game.stop();
  writeFileSync(game.path, JSON.stringify(state));
  game.restart();
  const reset = game.act("UALICE", { kind: "bankrupt" });
  assert.deepEqual(reset.owned, ["retired-title"]);
  assert.deepEqual(resolveFlair(reset), {});
});

for (const scenario of [
  { reason: "the loss is small", budgets: [10], counterparty: true, minutes: 15 },
  { reason: "no one else traded", budgets: Array<number>(8).fill(100), counterparty: false, minutes: 15 },
  { reason: "the buys are outside the day", budgets: Array<number>(8).fill(100), counterparty: true, minutes: 1441 },
]) test(`a sell-back raises no flag when ${scenario.reason}`, context => {
  const game = setup(context, { liquidity: 100 });
  const { id } = game.create("OWNER", start + 2 * day);
  const shares = scenario.budgets.reduce((total, budget) => total + game.trade("UPLAYER", id, budget, "NO").shares, 0);
  if (scenario.counterparty) game.trade("UOTHER", id, 50, "YES");
  game.setTime(start + scenario.minutes * 60_000);
  game.trade("UPLAYER", id, shares, "NO", "sell");
  assert.equal(parseState(readFileSync(game.path)).flags, undefined);
});

for (const { minutes, pieces } of [{ minutes: 15, pieces: 8 }, { minutes: 75, pieces: 1 }]) {
  test(`sell-back losses flag once after ${minutes} minutes in ${pieces} sale(s)`, context => {
    const notify = context.mock.fn();
    const game = setup(context, { liquidity: 100, onTeamingFlag: notify });
    const { id } = game.create();
    const buyShares = () => {
      const shares = Array.from({ length: 8 }, () => game.trade("UPLAYER", id, 100, "NO").shares).reduce((total, bought) => total + bought, 0);
      for (const buyer of ["UOTHER", "UTHIRD"]) game.trade(buyer, id, 50, "YES");
      return shares;
    };
    const shares = buyShares();
    const chunk = Math.floor(shares / pieces);
    let proceeds = 0;
    for (let piece = 1; piece <= pieces; piece++) {
      game.setTime(start + (minutes + piece - 1) * 60_000);
      proceeds += game.trade("UPLAYER", id, piece === pieces ? shares - chunk * (pieces - 1) : chunk, "NO", "sell").credits;
      if (piece === 1 && pieces > 1) assert.equal(notify.mock.callCount(), 0);
      if (piece === pieces - 1) assert.equal(notify.mock.callCount(), 1);
    }
    const before = parseState(readFileSync(game.path));
    assert.ok(before.flags?.[0]);
    assert.equal(notify.mock.callCount(), 1);
    game.setTime(start + (minutes + pieces) * 60_000);
    const window = flaggedTradeWindow(before.flags[0], before.trades);
    const { preview } = planTradeUndo(before, id, window);
    game.act("UADMIN", { kind: "undoTrades", marketId: id, ...window, preview });
    assert.equal(parseState(readFileSync(game.path)).trades.filter(trade => trade.trade === "sell" && trade.undoId).length, pieces);
    assert.equal(before.flags[0].loss, 800 - proceeds);
    game.trade("UPLAYER", id, buyShares(), "NO", "sell");
    assert.equal(notify.mock.callCount(), 2);
  });
}

test("a sell-back returns its receipt despite a failed alert and only counts its shares once", context => {
  const notify = context.mock.fn(() => { throw new Error("Delivery unavailable"); });
  const errorLog = context.mock.method(console, "error", () => {});
  const game = setup(context, { liquidity: 100, onTeamingFlag: notify });
  const { id } = game.create();
  const shares = Array<number>(8).fill(100).reduce((total, budget) => total + game.trade("UPLAYER", id, budget, "NO").shares, 0);
  game.trade("UOTHER", id, 50, "YES");
  game.trade("UTHIRD", id, 50, "YES");
  const sale = game.trade("UPLAYER", id, shares, "NO", "sell");
  assert.equal(notify.mock.callCount(), 1);
  assert.deepEqual(errorLog.mock.calls.map(call => call.arguments[0]), ["Teaming notification failed"]);
  const rebuy = game.trade("UPLAYER", id, 50, "NO");
  assert.equal(game.trade("UPLAYER", id, rebuy.shares, "NO", "sell").credits, 49);
  const saved = parseState(readFileSync(game.path));
  assert.equal(saved.flags?.length, 1);
  assert.equal(saved.trades.find(trade => trade.trade === "sell")?.credits, sale.credits);
});

test("the bot creates and records a Slack post without becoming a player", (context) => {
  const game = setup(context, { botUserId: "UBOT" });
  const market = game.create("UBOT");
  game.act("UBOT", { kind: "post", marketId: market.id, channel: "CMARKET", ts: "1" });
  game.restart();
  assert.equal(game.market(market.id).creatorId, "UBOT");
  assert.deepEqual(game.market(market.id).post, { channel: "CMARKET", ts: "1" });
  assert.equal(parseState(readFileSync(game.path)).players.UBOT, undefined);
});

test("bot house markets skip the per-creator limits that still refuse players", (context) => {
  const game = setup(context, { botUserId: "UBOT", unsettledLimit: 1, weeklyCreationLimit: 1 });
  game.create("UBOT");
  game.checkCreate("UBOT", { question: "Q?", criteria: "C", closeAt: start + day, decideAt: start + 2 * day }, "check");
  game.create("UBOT");
  game.create("ALICE");
  assert.throws(() => game.create("ALICE"), /Unsettled market limit reached/);
  const weekly = setup(context, { unsettledLimit: 5, weeklyCreationLimit: 1 });
  weekly.create("ALICE");
  assert.throws(() => weekly.create("ALICE"), /Weekly creation limit reached/);
});

test("moderators can resolve and void other markets with an audit trail but cannot edit or reopen them", (context) => {
  const game = setup(context);
  const state = parseState(readFileSync(game.path));
  writeFileSync(game.path, JSON.stringify({ ...state, moderators: ["UMOD"] }));
  game.restart();
  const { id: marketId } = game.close(game.create().id);
  const resolved = game.act("UMOD", { kind: "resolve", marketId, winner: "YES" }, "resolve-market");
  assert.deepEqual(resolved.settlement, { status: "resolved", winner: "YES", settledAt: new Date(start).toISOString() });
  assert.throws(() => game.act("UMOD", { ...adminDetails, kind: "editMarket", marketId, question: "Changed?" }, "edit"), /Admin access required/);
  assert.throws(() => game.act("UMOD", { ...adminDetails, kind: "reopenMarket", marketId, expectedSettlement: resolved.settlement }, "reopen"), /Admin access required/);
  assert.equal(game.act("UMOD", { kind: "void", marketId }, "void-market").status, "voided");
  assert.deepEqual(parseState(readFileSync(game.path)).auditLog?.map(({ action, adminId, subject }) =>
    [action, adminId, subject]), [["void", "UMOD", marketId], ["resolve", "UMOD", marketId]]);
});

test("non-admins cannot grant moderator access", (context) => {
  const action = { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "slack" } as const;
  assert.throws(() => setup(context).act("UMOD", action, "self-grant"), /Admin access required/);
});

test("invalid moderator data is warned about and dropped", (context) => {
  const warn = context.mock.method(console, "warn", () => {});
  const invalid = Buffer.from(JSON.stringify({ ...emptyState(), moderators: ["UMOD", "UMOD"] }));
  assert.equal(parseState(invalid).moderators, undefined);
  assert.deepEqual(warn.mock.calls[0].arguments, ["Ignoring invalid state field: moderators"]);
});

test("adjust balance validates inputs, skips allowances and saves only the balance diff", (context) => {
  const game = setup(context);
  game.balance("UADMIN");
  game.setTime(start + 7 * day);
  const original = readFileSync(game.path);
  const action = { kind: "adjustBalance", playerId: "UADMIN", delta: -1100, reason: "  Correction  ", source: "site" } as const;
  for (const [override, error] of [
    [{ delta: 0 }, /cannot be zero/], [{ delta: 0.5 }, /safe integer/],
    [{ delta: Number.MAX_SAFE_INTEGER }, /Balance must be a safe integer/],
    [{ delta: 1_000_000_000 }, /Balance limit exceeded/],
    [{ playerId: "UMISSING" }, /Player not found/], [{ reason: " " }, /Reason is required/],
    [{ reason: "a".repeat(501) }, /Reason exceeds/],
  ] as const) assert.throws(() => game.act("UADMIN", { ...action, ...override }, "refused"), error);
  assert.throws(() => game.act("UADMIN", action), /Request ID is required/);
  assert.throws(() => game.act("UOTHER", action, "refused"), /Admin access required/);
  assert.deepEqual(readFileSync(game.path), original);
  assert.equal(game.act("UADMIN", action, "request").balance, -100);
  const saved = parseState(readFileSync(game.path));
  assert.equal(saved.players.UADMIN.allowancePeriodStart, start);
  assert.deepEqual(saved.interactions, {});
  assert.deepEqual(saved.auditLog, [{
    adminId: "UADMIN", action: "adjustBalance", subject: "UADMIN", source: "site", requestId: "request",
    reason: "Correction", at: new Date(start + 7 * day).toISOString(),
    changes: [{ field: ["balance"], before: 1000, after: -100 }],
  }]);
});

test("set admin checks membership on grant and retains a live last admin", (context) => {
  let active = true;
  const game = setup(context, { isActiveMember: (id) => active && id === "UNEW" });
  const grant = { kind: "setAdmin", userId: "UNEW", enabled: true, reason: "On call", source: "site" } as const;
  const original = readFileSync(game.path);
  for (const requestId of [undefined, " "]) assert.throws(() => game.act("UADMIN", grant, requestId), /Request ID is required/);
  assert.throws(() => game.act("UADMIN", { ...grant, userId: "UOTHER" }, "refused"), /channel member/);
  assert.throws(() => game.act("UADMIN", { ...grant, userId: "UADMIN", enabled: false }, "refused"), /last admin/);
  assert.deepEqual(readFileSync(game.path), original);
  assert.deepEqual(game.act("UADMIN", grant, "grant"), ["UADMIN", "UNEW"]);
  const granted = readFileSync(game.path);
  assert.throws(() => game.act("UADMIN", grant, "no-op"), /Admin status is unchanged/);
  assert.deepEqual(readFileSync(game.path), granted);
  active = false;
  assert.deepEqual(game.act("UNEW", { ...grant, userId: "UADMIN", enabled: false }, "revoke"), ["UNEW"]);
  assert.throws(() => game.act("UADMIN", grant, "refused"), /Admin access required/);
  const { players, auditLog } = parseState(readFileSync(game.path));
  assert.deepEqual(players, {});
  const common = { action: "setAdmin", source: "site", reason: "On call", at: new Date(start).toISOString() };
  assert.deepEqual(auditLog, [
    { ...common, adminId: "UNEW", subject: "UADMIN", requestId: "revoke",
      changes: [{ field: ["admin"], before: true, after: false }] },
    { ...common, adminId: "UADMIN", subject: "UNEW", requestId: "grant",
      changes: [{ field: ["admin"], before: false, after: true }] },
  ]);
});

test("Slack audits admin powers once and leaves creator paths out", (context) => {
  const game = setup(context);
  const { id: marketId } = game.create();
  const { shares } = game.trade("ALICE", marketId, 20);
  game.act("OWNER", { kind: "exclude", marketId, excludedIds: ["ALICE"] });
  game.act("UADMIN", { kind: "exclude", marketId, excludedIds: [] });
  game.act("UADMIN", { kind: "exclude", marketId, excludedIds: [] });
  game.close(marketId);
  game.act("UADMIN", { kind: "resolve", marketId, winner: "YES" });
  const action = { kind: "void", marketId } as const;
  game.act("UADMIN", action, "void-request");
  game.act("UADMIN", action, "void-request");
  const owned = game.create("UADMIN").id;
  game.act("UADMIN", { kind: "exclude", marketId: owned, excludedIds: ["ALICE"] });
  game.act("UADMIN", { kind: "close", marketId: owned });
  game.act("UADMIN", { kind: "resolve", marketId: owned, winner: "NO" });
  const saved = parseState(readFileSync(game.path));
  assert.deepEqual(saved.auditLog?.map(({ action, source, reason }) => [action, source, reason]),
    [["void", "slack", undefined], ["resolve", "slack", undefined], ["exclude", "slack", undefined]]);
  assert.equal(saved.auditLog?.[0].requestId, "void-request");
  const knownAudit = saved.auditLog?.filter(isKnownAuditEntry);
  assert.equal(knownAudit?.length, saved.auditLog?.length);
  assert.deepEqual(knownAudit?.slice(0, 2).map(({ payout }) => payout), [
    { playersPaid: 0, totalCreditsPaid: "0" }, { playersPaid: 1, totalCreditsPaid: String(shares) },
  ]);
  assert.ok(knownAudit?.every(({ changes }) => changes.every(({ field }) =>
    ["settlement", "outstanding", "excludedIds"].includes(field[0]))));
  assert.deepEqual(knownAudit?.[2].changes, [{ field: ["excludedIds"], before: ["ALICE"], after: [] }]);
  assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...saved, auditLog: [null] }))), /auditLog/);
});

test("audit saves atomically and retains the newest entries at the cap", (context) => {
  let failSave = false;
  const game = setup(context, { writeState: (descriptor, contents) => {
    if (failSave) throw new Error("write failure");
    writeFileSync(descriptor, contents);
  } });
  game.balance("ALICE");
  const action = { kind: "adjustBalance", playerId: "ALICE", delta: 1, reason: "Correction", source: "site" } as const;
  game.act("UADMIN", action, "initial");
  const saved = parseState(readFileSync(game.path));
  assert.ok(saved.auditLog?.length);
  saved.auditLog = Array(1000).fill(saved.auditLog[0]);
  writeFileSync(game.path, JSON.stringify(saved));
  game.restart();
  const original = readFileSync(game.path);
  failSave = true;
  assert.throws(() => game.act("UADMIN", action, "latest"), /write failure/);
  assert.deepEqual(readFileSync(game.path), original);
  failSave = false;
  assert.equal(game.act("UADMIN", action, "latest").balance, 1002);
  const log = parseState(readFileSync(game.path)).auditLog;
  assert.equal(log?.length, 1000);
  assert.equal(log?.[0].requestId, "latest");
  assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...saved, auditLog: [...saved.auditLog!, log![0]] }))), /auditLog/);
});

test("an 800-credit buy fills on a default market when the balance covers it", (context) => {
  const { create, trade, balance } = setup(context);
  assert.equal(trade("ALICE", create().id, 800).credits, 800);
  assert.equal(balance("ALICE"), 200);
});

test("prices move together and fills retain the newest 5,000 trade prices", (context) => {
  const game = setup(context);
  const market = game.create();
  assert.equal(market.liquidity, 1_000);
  assert.deepEqual(market.priceBasisPoints, { YES: 5000, NO: 5000 });
  const { shares, credits } = game.trade("ALICE", market.id, 250);
  const prices = game.market(market.id).priceBasisPoints;
  const state = parseState(readFileSync(game.path));
  assert.deepEqual(state.trades, [{
    marketId: market.id, userId: "ALICE", trade: "buy", side: "YES", shares, credits, prices, at: new Date(start).toISOString(),
  }]);
  assert.deepEqual([credits, Math.round(prices.YES / 100)], [250, 61]);
  assert.equal(prices.YES + prices.NO, 10_000);
  state.trades = [state.trades[0], ...Array(4_999).fill({ ...state.trades[0], side: "NO" })];
  writeFileSync(game.path, JSON.stringify(state));
  game.restart();
  game.trade("ALICE", market.id, 1, "YES", "sell");
  const { trades } = parseState(readFileSync(game.path));
  assert.deepEqual([trades.length, trades[0].side, trades.at(-1)?.trade], [5_000, "NO", "sell"]);
});

test("choice labels are validated, trimmed and priced in opposite directions", (context) => {
  const game = setup(context);
  for (const labels of [undefined, [], ["Rain"], ["Rain", " Rain "], ["Rain", " "],
    ["Rain", "x".repeat(41)], Array.from({ length: 11 }, (_, index) => String(index))]) {
    assert.throws(() => game.createChoice(labels), /2 to 10 unique choices/);
  }
  const { id, priceBasisPoints } = game.createChoice([" Rain ", "Snow", "__proto__"]);
  assert.deepEqual(priceBasisPoints, { Rain: 3334, Snow: 3333, ["__proto__"]: 3333 });
  const pending = game.quote("ALICE", id, 20, "Rain");
  game.trade("OWNER", id, 30, "Snow");
  game.restart();
  const moved = game.confirm("ALICE", pending.id);
  assert.equal(moved.kind, "requoted");
  assert.equal(game.confirm("ALICE", moved.quote.id).kind, "filled");
  const before = game.market(id).priceBasisPoints;
  game.trade("ALICE", id, 50, "Rain");
  const after = game.market(id).priceBasisPoints;
  game.restart();
  const saved = parseState(readFileSync(game.path)).trades.at(-1);
  assert.deepEqual([saved?.side, saved?.prices], ["Rain", after]);
  assert.ok(after.Rain > before.Rain && after.Snow < before.Snow && after.__proto__ < before.__proto__);
});

test("choice settlement pays only the winner and void reverses the ledger", (context) => {
  const game = setup(context, { bankruptcyThreshold: 1001 });
  const { id } = game.createChoice(["Rain", "Snow", "Clear"]);
  const win = game.trade("BOB", id, 40, "Rain");
  const loss = game.trade("ALICE", id, 20, "Snow");
  const exit = game.quote("ALICE", id, loss.shares, "Snow", "sell");
  assert.equal(game.act("OWNER", { kind: "leaderboard" }).find((row) => row.userId === "ALICE")?.equity,
    1000);
  assert.throws(() => game.act("ALICE", { kind: "bankrupt" }), /unsettled positions/);
  game.act("OWNER", { kind: "exclude", marketId: id, excludedIds: ["ALICE"] });
  assert.throws(() => game.quote("ALICE", id, 20, "Snow"), /can't bet/);
  game.close(id);
  assert.throws(() => game.resolve(id, "YES"), /Select a choice/);
  game.resolve(id, "Rain");
  assert.deepEqual([game.balance("BOB"), game.balance("ALICE")], [1000 - win.credits + win.shares, 1000 - loss.credits]);
  game.voidMarket(id);
  assert.deepEqual([game.balance("BOB"), game.balance("ALICE")], [1000, 1000]);
  assert.deepEqual(game.act("ALICE", { kind: "positions" })[0].shares, { Rain: 0, Snow: 0, Clear: 0 });
});

for (const [name, outstanding, choice, budget, shares, partialSell] of [
  ["midpoint with tiny tails", { YES: 4000, NO: 0 }, "NO", 3500, 7499, 6960],
  ["midpoint cancellation", { A: 1000, B: 600, C: 0 }, "C", 400, 1399, 1170],
] as const) test(`choice pricing guards ${name}`, () => {
  const fill = choiceBuyFill(outstanding, choice, budget, 10);
  const proceeds = choiceSellProceeds({ ...outstanding, [choice]: shares + 1 }, choice, partialSell, 10);
  assert.deepEqual([fill.shares, proceeds], [shares, budget - 1]);
});

test("choice buys refuse to exceed the market limit", () => {
  assert.throws(() => choiceBuyFill({ A: 5000, B: 0 }, "A", 2, 10), /This market is at its limit\./);
});

test("seeded choice trades keep 10000 basis points and closed trade cycles never profit", () => {
  let seed = 789;
  const next = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 16) % limit;
  };
  for (const [count, liquidity] of [[2, 10], [3, 100], [7, 17], [10, 500], [3, 100_000]]) {
    const labels = Array.from({ length: count }, (_, index) => String(index));
    const starting = Object.fromEntries(labels.map((label) => [label, next(1600)]));
    const outstanding = { ...starting };
    const checkPrices = () => assert.equal(Object.values(choicePriceBasisPoints(outstanding, labels, liquidity))
      .reduce((sum, price) => sum + price, 0), 10_000);
    checkPrices();
    for (let cycle = 0; cycle < 25; cycle++) {
      let net = 0;
      for (const label of [labels[0], labels[1], labels[next(count)], labels[next(count)]]) {
        const buy = choiceBuyFill(outstanding, label, 1 + next(800), liquidity);
        const sell = next(buy.shares);
        outstanding[label] += buy.shares;
        checkPrices();
        const roundTripLoss = buy.credits - choiceSellProceeds(outstanding, label, buy.shares, liquidity);
        assert.ok(roundTripLoss >= 0 && roundTripLoss <= 2, `round-trip loss ${roundTripLoss} at liquidity ${liquidity}`);
        net += choiceSellProceeds(outstanding, label, sell, liquidity) - buy.credits;
        outstanding[label] -= sell;
        checkPrices();
      }
      const remaining = [...labels];
      while (remaining.length) {
        const [label] = remaining.splice(next(remaining.length), 1);
        net += choiceSellProceeds(outstanding, label, outstanding[label] - starting[label], liquidity);
        outstanding[label] = starting[label];
        checkPrices();
      }
      assert.ok(net <= 0, `cycle ${cycle}, liquidity ${liquidity}, net ${net}`);
    }
  }
});

test("round trip never profits", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const cash = game.balance("ALICE");
  const buy = game.trade("ALICE", id, 10);
  const sell = game.trade("ALICE", id, buy.shares, "YES", "sell");
  assert.ok(sell.credits <= buy.credits);
  assert.ok(game.balance("ALICE") <= cash);
});

test("split buys never yield more shares for the same budget", (context) => {
  const game = setup(context);
  const single = game.trade("ALICE", game.create().id, 75).shares;
  const { id } = game.create();
  const split = [11, 31, 33].reduce((total, amount) => total + game.trade("ALICE", id, amount).shares, 0);
  assert.ok(split <= single);
});

test("house loss stays within the LMSR bound with either winner", (context) => {
  const game = setup(context, { liquidity: 17 });
  for (const winner of ["YES", "NO"] as const) {
    const { id } = game.create();
    for (const amount of [100, 100, 100, 50]) game.trade("ALICE", id, amount, winner);
    game.trade("BOB", id, 8, winner === "YES" ? "NO" : "YES");
    game.close(id);
    game.resolve(id, winner);
    assert.ok(game.balance("ALICE") + game.balance("BOB") - 2000 <= Math.ceil(17 * Math.log(2)));
    game.voidMarket(id);
  }
});

test("binary pricing keeps the underflowed midpoint buy cost", () => {
  assert.deepEqual(buyFill({ YES: 800, NO: 0 }, "NO", 750, 1), { shares: 1549, credits: 750 });
});

test("1,000 seeded trades keep whole credits, shares and ledger entries", (context) => {
  const game = setup(context);
  const markets = Array.from({ length: 3 }, () => game.create().id);
  const players = ["PLAYER0", "PLAYER1", "PLAYER2", "PLAYER3"];
  let seed = 783;
  const next = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 16) % limit;
  };
  for (let tradeIndex = 0; tradeIndex < 1000; tradeIndex++) {
    const actor = players[next(players.length)];
    const marketId = markets[next(markets.length)];
    const side = next(2) === 0 ? "YES" : "NO";
    const held = game.act(actor, { kind: "positions" }).find((position) => position.marketId === marketId)?.shares[side] ?? 0;
    const offer = held > 0 && next(2) === 0
      ? game.trade(actor, marketId, 1 + next(held), side, "sell")
      : game.trade(actor, marketId, 1 + next(2), side);
    assert.ok([offer.credits, offer.shares].every(Number.isSafeInteger));
  }
  for (const actor of players) {
    assert.ok(Number.isSafeInteger(game.balance(actor)));
    assert.ok(game.act(actor, { kind: "positions" }).every(({ shares, netCredits }) =>
      [shares.YES, shares.NO, netCredits].every(Number.isSafeInteger)));
  }
});

test("zero-share buys and unheld sells are refused without writes", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const before = readFileSync(game.path);
  assert.throws(() => game.quote("ALICE", id, 0), /zero shares/);
  assert.throws(() => game.quote("ALICE", id, 1, "YES", "sell"), /share count you hold/);
  assert.throws(() => game.quote("ALICE", id, 1.5), /safe integer/);
  assert.deepEqual(readFileSync(game.path), before);
});

test("moved and expired quotes are replaced without a fill", (context) => {
  const game = setup(context, { quoteLifetimeMs: 100 });
  const { id } = game.create();
  const original = game.quote("ALICE", id, 1);
  game.trade("BOB", id, 30);
  const moved = game.confirm("ALICE", original.id);
  assert.equal(moved.kind, "requoted");
  assert.notEqual(moved.quote.id, original.id);
  game.setTime(start + 100);
  const expired = game.confirm("ALICE", moved.quote.id);
  assert.equal(expired.kind, "requoted");
  assert.equal(game.balance("ALICE"), 1000);
  assert.deepEqual(game.act("ALICE", { kind: "positions" }), []);
  assert.equal(parseState(readFileSync(game.path)).trades.length, 1);
});

test("only the quoted actor can confirm", (context) => {
  const game = setup(context);
  const quote = game.quote("ALICE", game.create().id, 10);
  assert.throws(() => game.confirm("BOB", quote.id), /does not belong/);
  assert.equal(game.confirm("ALICE", quote.id).kind, "filled");
  assert.throws(() => game.confirm("ALICE", quote.id), /already used or has expired/);
  assert.equal(game.balance("ALICE"), 1000 - quote.credits);
});

test("creator and admin permissions apply within the engine", (context) => {
  const game = setup(context);
  const market = game.create();
  game.trade("OWNER", market.id, 10);
  game.trade("OWNER", market.id, 1, "YES", "sell");
  const replace = (actor: string, excludedIds: string[]) =>
    game.act(actor, { kind: "exclude", marketId: market.id, excludedIds });
  replace("OWNER", ["OWNER"]);
  assert.throws(() => game.quote("OWNER", market.id, 40), /You can't bet on this market/);
  replace("UADMIN", ["BOB"]);
  assert.throws(() => replace("ALICE", []), /Only the creator, an admin, or a moderator/);
  assert.throws(() => game.act("OWNER", { kind: "void", marketId: market.id }), /Only an admin/);
  assert.throws(() => game.close(market.id), /You bet on this market/);
  game.setTime(Date.parse(market.closeAt));
  assert.throws(() => game.resolve(market.id), /You bet on this market/);
  assert.throws(() => game.act("BOB", { kind: "resolve", marketId: market.id, winner: "YES" }), /creator, an admin, or a moderator/);
  game.act("UADMIN", { kind: "resolve", marketId: market.id, winner: "YES" });
  assert.throws(() => replace("OWNER", []), /already settled/);
  assert.deepEqual(game.market(market.id).excludedIds, ["BOB"]);
});

test("scheduled close refuses new and previously quoted trades", (context) => {
  const game = setup(context);
  const market = game.create();
  const pending = game.quote("ALICE", market.id, 20);
  assert.throws(() => game.resolve(market.id), /closed market/);
  game.setTime(Date.parse(market.closeAt));
  assert.equal(game.market(market.id).status, "closed");
  assert.throws(() => game.confirm("ALICE", pending.id), /not open/);
  assert.throws(() => game.quote("ALICE", market.id, 20), /not open/);
});

for (const parentExcluded of [false, true]) test(`holders excluded on ${parentExcluded ? "the condition market" : "this market"} can sell but cannot quote or confirm buys`, context => {
  const game = setup(context);
  const exclusionMarket = game.create();
  const { id } = parentExcluded ? game.create("UBOB", undefined, { marketId: exclusionMarket.id, outcome: "YES" }) : exclusionMarket;
  game.trade("ALICE", id, 40);
  const buy = game.quote("ALICE", id, 40);
  const sell = game.quote("ALICE", id, 1, "YES", "sell");
  game.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "site" }, "grant");
  game.act("UMOD", { kind: "exclude", marketId: exclusionMarket.id, excludedIds: ["ALICE"] });
  assert.equal(parseState(readFileSync(game.path)).auditLog?.find(entry => entry.action === "exclude")?.adminId, "UMOD");
  assert.throws(() => game.quote("ALICE", id, 40), /You can't bet on this market/);
  assert.throws(() => game.confirm("ALICE", buy.id), /You can't bet on this market/);
  assert.equal(game.confirm("ALICE", sell.id).kind, "filled");
  assert.equal(game.trade("ALICE", id, 1, "YES", "sell").trade, "sell");
});

test("a creator who bought hands off closing and resolution even after selling", (context) => {
  const game = setup(context);
  game.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "site" }, "grant");
  const { id: marketId } = game.create("UADMIN");
  game.trade("UMOD", marketId, 20);
  const { shares } = game.trade("UADMIN", marketId, 40);
  assert.throws(() => game.act("UADMIN", { kind: "close", marketId }), /You bet on this market/);
  assert.throws(() => game.act("UADMIN", { kind: "resolve", marketId, winner: "YES" }), /You bet on this market/);
  assert.throws(() => game.voidMarket(marketId), /You bet on this market/);
  const edit = { ...adminDetails, kind: "editMarket", marketId } as const;
  assert.throws(() => game.act("UADMIN", { ...edit, closeAt: start + 60_000 }, "shorten"), /You bet on this market/);
  assert.equal(game.act("UADMIN", { ...edit, question: "Will it rain today?" }, "copy-edit").question, "Will it rain today?");
  game.trade("UADMIN", marketId, shares, "YES", "sell");
  game.restart();
  const close = { kind: "close", marketId, reason: "The result is official", source: "site" } as const;
  assert.throws(() => game.act("UADMIN", close, "self-close"), /You bet on this market/);
  assert.throws(() => game.act("UMOD", { kind: "close", marketId }), /Reason is required/);
  assert.equal(game.act("UMOD", close, "mod-close").status, "closed");
  assert.throws(() => game.act("UADMIN", { kind: "resolve", marketId, winner: "YES" }), /You bet on this market/);
  assert.throws(() => game.act("UADMIN", { ...edit, closeAt: start + day }, "restart-betting"), /You bet on this market/);
  const resolved = game.act("UMOD", { kind: "resolve", marketId, winner: "YES" }, "mod-resolve");
  assert.throws(() => game.voidMarket(marketId), /You bet on this market/);
  assert.throws(() => game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId,
    expectedSettlement: resolved.settlement }, "self-reopen"), /You bet on this market/);
  assert.deepEqual(parseState(readFileSync(game.path)).auditLog?.filter(entry => entry.subject === marketId)
    .map(({ action, adminId }) => [action, adminId]), [["resolve", "UMOD"], ["close", "UMOD"], ["editMarket", "UADMIN"]]);
});

for (const linked of [false, true]) test(`the only staff member can settle with an audit note after trading on ${linked ? "a linked market" : "their own market"}`, context => {
  const game = setup(context, { isActiveMember: id => id === "UOTHER" });
  game.act("UADMIN", { ...adminDetails, kind: "setModerator", userId: "UADMIN", enabled: true }, "same-staff");
  const { id: marketId } = game.create("UADMIN");
  const tradedId = linked ? game.create("UPLAYER", undefined, { marketId, outcome: "NO" }).id : marketId;
  const { shares } = game.trade("UADMIN", tradedId, 40);
  const remove = { ...adminDetails, kind: "deleteMarket", marketId } as const;
  if (linked) {
    game.trade("UADMIN", tradedId, shares, "YES", "sell");
    game.act("UADMIN", { ...adminDetails, kind: "setModerator", userId: "UMOD", enabled: true }, "grant");
    assert.throws(() => game.act("UADMIN", { kind: "close", marketId }), /You bet on a linked market/);
    game.act("UADMIN", { ...adminDetails, kind: "setModerator", userId: "UMOD", enabled: false }, "revoke");
  }
  assert.equal(game.act("UADMIN", { kind: "close", marketId }).status, "closed");
  assert.equal(game.act("UADMIN", { kind: "resolve", marketId, winner: "NO" }).status, "resolved");
  game.act("UADMIN", { ...adminDetails, kind: "setAdmin", userId: "UOTHER", enabled: true }, "add-admin");
  assert.equal(game.act("UADMIN", remove, "admin-deletes-own-market").status, "voided");
  assert.deepEqual(parseState(readFileSync(game.path)).auditLog?.filter(entry => entry.subject === marketId)
    .map(entry => [entry.action, isKnownAuditEntry(entry) && entry.creatorConflictFallback]), [["deleteMarket", undefined], ["resolve", true], ["close", true]]);
});

test("only a moderator or admin can clear the creator's no-bet pledge", (context) => {
  const game = setup(context);
  game.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "site" }, "grant");
  const { id: marketId } = game.act("UOWNER", { kind: "create", question: "Will it rain?", criteria: "Official report",
    closeAt: start + day, decideAt: start + 2 * day, creatorWontBet: true });
  game.restart();
  assert.throws(() => game.quote("UOWNER", marketId, 30), /You said you won't bet on this market/);
  const clear = { kind: "clearCreatorBetLock", marketId, reason: "Correct the creator's pledge", source: "site" } as const;
  assert.throws(() => game.act("UOWNER", clear, "owner-clear"), /Admin or moderator access required/);
  game.act("UMOD", clear, "moderator-clear");
  assert.equal(game.trade("UOWNER", marketId, 30).trade, "buy");
});

test("settlement counts fees in results and excludes debits and refunds from bankruptcy partnerships", (context) => {
  const game = setup(context, { buyFeeBasisPoints: 200, liquidity: 10 });
  const { id } = game.create();
  game.trade("SEEDER", id, 15);
  const { shares, credits, fee } = game.trade("ALICE", id, 51);
  assert.deepEqual([shares, credits, fee], [52, 51, 2]);
  const state = () => parseState(readFileSync(game.path));
  game.setTime(start + 1000);
  assert.ok(game.trade("ALICE", id, 10, "NO").redeemed);
  const at = new Date(start + 1000).toISOString();
  game.setTime(start + 2000);
  game.trade("BOB", id, 50, "NO");
  game.options.buyFeeBasisPoints = 0;
  game.restart();
  game.act("UADMIN", { kind: "undoTrades", marketId: id, startAt: at, endAt: at });
  assert.deepEqual([state().markets[id].positions.ALICE.costMicros?.YES, game.balance("ALICE")], ["51000000", 947]);
  assert.deepEqual(state().economy?.filter(record => record.fee && record.userId === "ALICE").map(record => record.amount), [-2, -1, 1]);
  assert.equal(game.close(id).status, "closed");
  assert.deepEqual(game.act("UADMIN", { kind: "resolve", marketId: id, winner: "YES" }).settlement,
    { status: "resolved", winner: "YES", settledAt: new Date(start + 2000).toISOString() });
  assert.throws(() => game.resolve(id), /closed market/);
  assert.deepEqual(settledResults(state(), "ALICE", start + 2000, assert.fail).results[0].viewer, { kind: "loss", net: -1 });
  assert.deepEqual(bankruptcyPartners(state(), "BOB", new Date(start + 2000).toISOString()), [["SEEDER", 5n], ["ALICE", 1n]]);
});

test("exact void reverses buys, profitable sells and payouts", (context) => {
  const game = setup(context);
  for (const settle of [false, true]) {
    const { id } = game.create();
    const bought = game.trade("ALICE", id, 30);
    game.trade("BOB", id, 250);
    const sold = game.trade("ALICE", id, 55, "YES", "sell");
    assert.ok(sold.credits > bought.credits && bought.shares > sold.shares);
    if (settle) {
      game.close(id);
      game.resolve(id);
    }
    game.setTime(start + (settle ? 2 : 1));
    assert.deepEqual(game.voidMarket(id).settlement,
      { status: "voided", settledAt: new Date(start + (settle ? 2 : 1)).toISOString() });
    assert.throws(() => game.voidMarket(id), /already voided/);
    for (const actor of ["ALICE", "BOB"]) {
      assert.equal(game.balance(actor), 1000);
      assert.deepEqual(game.act(actor, { kind: "positions" }).find((position) => position.marketId === id), {
        marketId: id, status: "voided", shares: { YES: 0, NO: 0 }, netCredits: 0,
      });
    }
  }
});

test("negative balances block buys while sells still fill", (context) => {
  const game = setup(context);
  const first = game.create().id;
  const second = game.create().id;
  game.trade("ALICE", first, 100);
  game.close(first);
  game.resolve(first);
  let spend = 0;
  while (game.balance("ALICE") > 0) spend += game.trade("ALICE", second, Math.min(250, game.balance("ALICE"))).shares;
  game.voidMarket(first);
  assert.ok(game.balance("ALICE") < 0);
  assert.throws(() => game.quote("ALICE", second, 1), /Insufficient credits/);
  assert.ok(game.trade("ALICE", second, spend, "YES", "sell").credits > 0);
});

test("criteria and future close are required", (context) => {
  const game = setup(context);
  assert.throws(() => game.create("OWNER", start), /future/);
  assert.throws(() => game.act("OWNER", {
    kind: "create", question: "Will it rain?", criteria: " ", closeAt: start + day, decideAt: start + 2 * day,
  }), /Resolution criteria/);
});

test("creation caps count closed unsettled and all recent creations", (context) => {
  const game = setup(context, { unsettledLimit: 1, weeklyCreationLimit: 2 });
  const first = game.create().id;
  game.close(first);
  assert.throws(() => game.create(), /Unsettled/);
  game.resolve(first);
  game.voidMarket(game.create().id);
  game.setTime(start + 7 * day - 1);
  assert.throws(() => game.create(), /Weekly/);
  game.setTime(start + 7 * day);
  assert.equal(game.create().status, "open");
});

test("weekly allowance tops up existing players and leaves new players at 1,000", (context) => {
  const game = setup(context);
  const balances = { U400: 400, U1950: 1950, U2000: 2000, U3000: 3000 };
  const players = Object.fromEntries(Object.entries(balances).map(([actorId, balance]) =>
    [actorId, { balance, allowancePeriodStart: start, bankruptcyCount: 0, bankruptcyMonth: null }]));
  writeFileSync(game.path, JSON.stringify({ ...emptyState(), players }));
  game.restart();
  game.setTime(start + 7 * day);
  assert.deepEqual([...Object.keys(balances), "UNEW"].map(actorId => game.balance(actorId)),
    [500, 2000, 2000, 3000, 1000]);
  game.setTime(start + 14 * day);
  assert.equal(game.balance("UNEW"), 1100);
});

test("allowance pays once per period and skips missed periods", (context) => {
  const schedules = [
    ["weekly", "2026-04-06", "2026-04-13", "2026-05-04"],
    ["monthly", "2026-04-01", "2026-05-01", "2026-08-01"],
    ["quarterly", "2026-04-01", "2026-07-01", "2027-04-01"],
  ] as const;
  for (const [allowancePeriod, first, next, later] of schedules) {
    const game = setup(context, { allowancePeriod, allowanceAmount: 70 }, Date.parse(first));
    assert.equal(game.balance("ALICE"), 1000);
    game.setTime(Date.parse(next) - 1);
    assert.equal(game.balance("ALICE"), 1000);
    game.setTime(Date.parse(next));
    assert.equal(game.balance("ALICE"), 1070);
    assert.equal(game.balance("ALICE"), 1070);
    game.setTime(Date.parse(later));
    assert.equal(game.balance("ALICE"), 1140);
  }
});

test("bankruptcy rejects high balances and unsettled holdings", (context) => {
  const game = setup(context);
  const reset = () => game.act("ALICE", { kind: "bankrupt" });
  assert.throws(reset, /Balance/);
  const market = game.create();
  for (const amount of [250, 250, 250, 250]) game.trade("ALICE", market.id, amount);
  game.close(market.id);
  assert.throws(reset, /unsettled positions/);
  game.resolve(market.id, "NO");
  assert.equal(reset().balance, 500);
});

test("bankruptcy month boundaries follow Eastern standard and daylight time", (context) => {
  for (const boundary of ["2026-01-01T05:00:00Z", "2026-07-01T04:00:00Z"]) {
    const nextMonth = Date.parse(boundary);
    const game = setup(context, { bankruptcyThreshold: 1001 }, nextMonth - 1);
    const reset = () => game.act("ALICE", { kind: "bankrupt" });
    assert.equal(reset().bankruptcyCount, 1);
    assert.throws(reset, /already used this month/);
    game.setTime(nextMonth);
    assert.equal(reset().bankruptcyCount, 2);
  }
});

test("leaderboard ranks by cash plus open bet cost, then ID", (context) => {
  const game = setup(context, { bankruptcyThreshold: 1001 });
  const { id } = game.create();
  const bought = game.trade("BOB", id, 100);
  game.balance("ZOE");
  game.balance("ALICE");
  game.act("LOSER", { kind: "bankrupt" });
  const before = game.market(id).priceBasisPoints.YES;
  game.trade("OWNER", id, 250);
  assert.ok(game.market(id).priceBasisPoints.YES > before);
  const board = game.act("OWNER", { kind: "leaderboard" });
  assert.deepEqual(board.map(({ userId }) => userId), ["ALICE", "BOB", "OWNER", "ZOE", "LOSER"]);
  assert.equal(board.find(({ userId }) => userId === "BOB")?.equity, 1000);
  assert.equal(board.at(-1)?.bankruptcyCount, 1);

  assert.equal(bought.shares % 2, 0);
  game.trade("BOB", id, bought.shares / 2, "YES", "sell");
  const equity = () => game.act("OWNER", { kind: "leaderboard" }).find(({ userId }) => userId === "BOB")?.equity;
  assert.equal(equity(), game.balance("BOB") + bought.credits / 2);
  const fill = game.trade("BOB", id, 2, "NO");
  assert.equal(fill.redeemed, fill.shares);
  const remaining = bought.credits * (bought.shares / 2 - fill.shares) / bought.shares;
  assert.equal(equity(), game.balance("BOB") + Math.round(remaining));
  const cash = game.balance("BOB");
  game.setTime(start + day);
  game.act("UADMIN", { kind: "resolve", marketId: id, winner: "YES" });
  assert.equal(equity(), cash + bought.shares / 2 - fill.shares);
});

test("restart reseeds stale cost after a rollback sells all shares", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const bought = game.trade("ALICE", id, 100);
  const beforeSale = parseState(readFileSync(game.path)).markets[id].positions.ALICE;
  game.trade("ALICE", id, bought.shares, "YES", "sell");
  const saved = parseState(readFileSync(game.path));
  const position = saved.markets[id].positions.ALICE;
  position.costMicros = beforeSale.costMicros;
  position.costShares = beforeSale.costShares;
  writeFileSync(game.path, JSON.stringify(saved));
  const log = context.mock.method(console, "log", () => {});
  game.restart();
  const row = game.act("OWNER", { kind: "leaderboard" }).find(({ userId }) => userId === "ALICE");
  assert.equal(row?.equity, saved.players.ALICE.balance);
  const repaired = parseState(readFileSync(game.path)).markets[id].positions.ALICE;
  assert.deepEqual(repaired.costMicros, { YES: "0", NO: "0" });
  assert.deepEqual(repaired.costShares, repaired.shares);
  assert.deepEqual(log.mock.calls[0]?.arguments, ["Seeded position costs: 1 from trades, 0 from liquidation value"]);
});

test("legacy positions with incomplete history are seeded at liquidation value", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const saved = parseState(readFileSync(game.path));
  const { markets, players } = saved;
  const [yes, no] = [160, 125];
  players.ALICE = { ...players.OWNER };
  markets[id].positions.ALICE = { shares: { YES: yes, NO: no }, netCredits: -200 };
  markets[id].outstanding = { YES: yes, NO: no };
  writeFileSync(game.path, JSON.stringify(saved));
  game.restart();
  const pairs = Math.min(yes, no);
  const excess = game.quote("ALICE", id, Math.abs(yes - no), yes > no ? "YES" : "NO", "sell");
  const row = game.act("OWNER", { kind: "leaderboard" }).find(({ userId }) => userId === "ALICE");
  const before = game.balance("ALICE");
  assert.equal(row?.equity, before + pairs + excess.credits);
  assert.deepEqual(parseState(readFileSync(game.path)).markets[id].positions.ALICE.costMicros,
    { YES: String((pairs / 2 + excess.credits) * 1_000_000), NO: String(pairs * 500_000) });
  const fill = game.trade("ALICE", id, 1, "NO");
  assert.equal(fill.redeemed, no + fill.shares);
  assert.equal(game.balance("ALICE"), before + fill.redeemed - fill.credits);
  assert.deepEqual(parseState(readFileSync(game.path)).economy?.at(-1), {
    at: new Date(start).toISOString(), kind: "buy", amount: fill.redeemed - fill.credits, userId: "ALICE", marketId: id,
  });
});

test("legacy choice positions replay recorded buys and sells once", (context) => {
  const game = setup(context);
  const { id } = game.createChoice(["Rain", "Snow", "Clear"]);
  const bought = game.trade("ALICE", id, 80, "Rain");
  game.trade("ALICE", id, 20, "Snow");
  game.trade("ALICE", id, 30, "Rain", "sell");
  const saved = parseState(readFileSync(game.path));
  delete saved.markets[id].positions.ALICE.costMicros;
  writeFileSync(game.path, JSON.stringify(saved));
  game.restart();
  const rainCost = 80_000_000 - Math.floor(80_000_000 * 30 / bought.shares);
  assert.deepEqual(parseState(readFileSync(game.path)).markets[id].positions.ALICE.costMicros,
    { Rain: String(rainCost), Snow: "20000000", Clear: "0" });
  const seeded = readFileSync(game.path);
  game.restart();
  assert.deepEqual(readFileSync(game.path), seeded);
});

test("opposite buys cancel fewer, equal or more shares than the holding", async (context) => {
  for (const [amount, shares] of [[5, { YES: 10, NO: 0 }], [10, { YES: 0, NO: 0 }], [15, { YES: 0, NO: 10 }]] as const) {
    await context.test(`opposite buy for ${amount} credits`, (subtest) => {
      const game = setup(subtest, { liquidity: 100 });
      const { id, liquidity } = game.create();
      const first = game.trade("ALICE", id, 11);
      const before = game.balance("ALICE");
      const pending = game.quote("ALICE", id, amount, "NO");
      const pairs = Math.min(first.shares, pending.shares);
      delete game.options.liquidity;
      game.restart();
      assert.deepEqual(game.confirm("ALICE", pending.id),
        { kind: "filled", quote: { ...pending, redeemed: pairs }, balance: before + pairs - pending.credits });
      const { markets, trades } = parseState(readFileSync(game.path));
      assert.deepEqual([markets[id].outstanding, markets[id].positions.ALICE.shares], [shares, shares]);
      assert.equal(trades.length, 2);
      assert.equal(trades[1].prices.YES, priceBasisPoints(first.shares - pending.shares, liquidity));
    });
  }
});

test("a change in pair count refreshes a quote at the same gap", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const pending = game.quote("ALICE", id, 5);
  const saved = parseState(readFileSync(game.path));
  saved.markets[id].outstanding = { YES: 8, NO: 8 };
  saved.markets[id].positions.ALICE = { shares: { YES: 8, NO: 8 }, netCredits: -8 };
  writeFileSync(game.path, JSON.stringify(saved));
  game.restart();
  const result = game.confirm("ALICE", pending.id);
  assert.deepEqual(result, { kind: "requoted", quote: { ...pending, id: result.quote.id, redeemed: 8 } });
});

test("leaderboard keeps closed unsettled holdings in equity", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const { credits } = game.trade("ALICE", id, 50);
  game.close(id);
  const row = game.act("OWNER", { kind: "leaderboard" }).find(({ userId }) => userId === "ALICE");
  assert.equal(row?.equity, game.balance("ALICE") + credits);
});

test("empty first boot without an admin seed, full restart recovery and byte-for-byte backup", (context) => {
  const game = setup(context, { adminIds: [], bankruptcyThreshold: 1001 });
  assert.ok(!existsSync(game.path));
  assert.deepEqual(game.act("OWNER", { kind: "markets" }), []);
  const { id } = game.create("OWNER", start + 9 * day);
  game.setTime(start + 7 * day);
  assert.equal(game.balance("CAROL"), 1000);
  game.act("CAROL", { kind: "bankrupt" });
  assert.equal(game.balance("OWNER"), 1100);
  const bought = game.quote("ALICE", id, 40);
  const fill = game.confirm("ALICE", bought.id, "interaction");
  game.close(id);
  game.resolve(id);
  const original = readFileSync(game.path);
  const before = game.act("ALICE", { kind: "positions" });
  game.restart();
  assert.deepEqual(readFileSync(`${game.path}.bak`), original);
  assert.deepEqual(readFileSync(game.path), original);
  assert.equal(game.market(id).status, "resolved");
  assert.deepEqual(game.act("ALICE", { kind: "positions" }), before);
  assert.deepEqual(game.confirm("ALICE", bought.id, "interaction"), fill);
  assert.equal(game.balance("ALICE"), 1000 - bought.credits + bought.shares);
  assert.equal(game.act("CAROL", { kind: "balance" }).bankruptcyCount, 1);
  assert.equal(game.balance("OWNER"), 1100);
});

test("malformed JSON and unknown schema refuse startup and preserve the file", (context) => {
  const game = setup(context, { adminIds: [] });
  game.stop();
  for (const contents of ["{", '{"schemaVersion":999}', '{"schemaVersion":1}']) {
    writeFileSync(game.path, contents);
    assert.throws(() => openEngine(game.options), (error: Error) => error.message.includes(game.path));
    assert.equal(readFileSync(game.path, "utf8"), contents);
  }
  assert.ok(!existsSync(`${game.path}.bak`));
});

test("a binary market saved without kind or exclusions reloads and trades", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const settled = game.create();
  game.voidMarket(settled.id);
  const state = JSON.parse(readFileSync(game.path, "utf8"));
  delete state.markets[id].excludedIds;
  delete state.markets[id].kind;
  delete state.trades;
  delete state.markets[settled.id].settlement.settledAt;
  writeFileSync(game.path, JSON.stringify(state));
  game.restart();
  assert.deepEqual(game.market(id).priceBasisPoints, { YES: 5000, NO: 5000 });
  const fill = game.trade("ALICE", id, 40);
  assert.equal(game.market(id).outstanding.YES, fill.shares);
  assert.deepEqual(game.market(settled.id).settlement, { status: "voided" });
});

test("nested state corruption refuses startup before overwriting the backup", (context) => {
  const game = setup(context);
  const { id } = game.create();
  game.trade("ALICE", id, 20);
  const quote = game.act("ALICE", { kind: "quote", marketId: id, trade: "buy", side: "NO", amount: 5 }, "quote-id");
  const original = readFileSync(game.path);
  game.restart();
  game.stop();
  const corruptions: [keyof State, (state: State) => void][] = [
    ["trades", (state) => { state.trades[0].at = "yesterday"; }],
    ["trades", (state) => { state.trades[0].redeemed = 0; }],
    ["quotes", (state) => { state.quotes[quote.id].quote.redeemed = 0; }],
    ["players", (state) => { state.players.ALICE.balance = 1.5; }],
    ["markets", (state) => { Reflect.deleteProperty(state.markets[id].positions.ALICE, "netCredits"); }],
    ["markets", (state) => { state.markets[id].positions.ALICE.shares.YES = 1.5; }],
    ["markets", (state) => { Reflect.deleteProperty(state.markets[id].outstanding, "NO"); }],
    ["quotes", (state) => { state.quotes[quote.id].quote.amount = 1.5; }],
    ["interactions", (state) => { state.interactions["quote-id"].result = []; }],
  ];
  for (const [field, corrupt] of corruptions) {
    const state: State = JSON.parse(original.toString("utf8"));
    corrupt(state);
    const contents = JSON.stringify(state);
    writeFileSync(game.path, contents);
    assert.throws(() => openEngine(game.options)[Symbol.dispose](), {
      message: `Cannot load ${game.path}: Invalid state field: ${field}`,
    });
    assert.equal(readFileSync(game.path, "utf8"), contents);
    assert.deepEqual(readFileSync(`${game.path}.bak`), original);
  }
});

test("an unrecognized create interaction still blocks replay", (context) => {
  const game = setup(context);
  const action = { kind: "create", question: "Will it rain?", criteria: "Weather report",
    closeAt: start + day, decideAt: start + 2 * day } as const;
  game.act("OWNER", action, "create-id");
  const saved = readFileSync(game.path, "utf8").replace('"action":"create"', '"action":"creat"');
  writeFileSync(game.path, saved);
  game.restart();
  assert.throws(() => game.act("OWNER", action, "create-id"), { message: "That request was already handled." });
  assert.equal(readFileSync(game.path, "utf8"), saved);
});

test("unknown interactions survive a later save byte for byte", (context) => {
  const game = setup(context);
  const warn = context.mock.method(console, "warn", () => {});
  const interactions = { future: { actorId: "ALICE", action: "constructor", result: { nested: [null, 42] }, version: 2 } };
  writeFileSync(game.path, JSON.stringify({ ...emptyState(), interactions }));
  game.restart();
  game.create();
  assert.ok(readFileSync(game.path, "utf8").includes(`"interactions":${JSON.stringify(interactions)}`));
  assert.equal(warn.mock.callCount(), 1);
});

test("interaction kinds reject case and whitespace variants", () => {
  for (const action of ["CREATE", "create ", " Confirm ", "settheme", "setArt", "setTheme"]) {
    const interactions = { saved: { actorId: "OWNER", action, result: null } };
    assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...emptyState(), interactions }))),
      { message: "Invalid state field: interactions" }, action);
  }
});

test("position without a player refuses startup and preserves the backup", (context) => {
  const game = setup(context);
  game.trade("ALICE", game.create().id, 20);
  const original = readFileSync(game.path);
  game.restart();
  game.stop();
  const state: State = JSON.parse(original.toString("utf8"));
  delete state.players.ALICE;
  const corrupted = JSON.stringify(state);
  writeFileSync(game.path, corrupted);
  assert.throws(() => openEngine(game.options)[Symbol.dispose](), {
    message: `Cannot load ${game.path}: Invalid state field: markets`,
  });
  assert.equal(readFileSync(game.path, "utf8"), corrupted);
  assert.deepEqual(readFileSync(`${game.path}.bak`), original);
});

test("directory sync sees the renamed state file", (context) => {
  let pending: string | undefined;
  const game = setup(context, { writeState: (descriptor, contents) => {
    writeFileSync(descriptor, contents);
    pending = contents;
  } });
  game.balance("ALICE");
  const fsync = fs.fsyncSync;
  let visibleAtDirectorySync: string | undefined;
  const sync = context.mock.method(fs, "fsyncSync", (descriptor: number) => {
    if (fs.fstatSync(descriptor).isDirectory()) visibleAtDirectorySync = readFileSync(game.path, "utf8");
    fsync(descriptor);
  });
  syncBuiltinESMExports();
  try {
    game.create();
    assert.equal(visibleAtDirectorySync, pending);
  } finally {
    sync.mock.restore();
    syncBuiltinESMExports();
  }
});

test("failed save leaves memory and disk unchanged and allows retry", (context) => {
  let fail = false;
  const game = setup(context, {
    writeState: (descriptor, contents) => {
      writeFileSync(descriptor, contents);
      if (fail) throw new Error("injected write failure");
    },
  });
  const pending = game.quote("ALICE", game.create().id, 20);
  const before = readFileSync(game.path);
  fail = true;
  assert.throws(() => game.confirm("ALICE", pending.id, "retry"), /Cannot save .*state.json.*injected write failure/);
  assert.deepEqual(readFileSync(game.path), before);
  assert.equal(game.balance("ALICE"), 1000);
  assert.deepEqual(game.act("ALICE", { kind: "positions" }), []);
  fail = false;
  assert.equal(game.confirm("ALICE", pending.id, "retry").kind, "filled");
});

test("post-rename sync failure blocks actions until restart reloads the fill", (context) => {
  const game = setup(context);
  const pending = game.quote("ALICE", game.create().id, 20);
  game.act("ALICE", { kind: "balance" }, "cached-balance");
  const fsync = fs.fsyncSync;
  const sync = context.mock.method(fs, "fsyncSync", (descriptor: number) => {
    if (fs.fstatSync(descriptor).isDirectory()) throw new Error("injected directory sync failure");
    fsync(descriptor);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => game.confirm("ALICE", pending.id, "fill"), {
      constructor: UnconfirmedSaveError, message: /Cannot save .*injected directory sync failure/,
    });
  } finally {
    sync.mock.restore();
    syncBuiltinESMExports();
  }
  assert.throws(() => game.balance("ALICE"), /restart required/i);
  assert.throws(() => game.act("ALICE", { kind: "balance" }, "cached-balance"), /restart required/i);
  assert.throws(() => game.confirm("ALICE", pending.id, "fill"), /restart required/i);
  game.restart();
  assert.equal(game.balance("ALICE"), 1000 - pending.credits);
  assert.deepEqual(game.confirm("ALICE", pending.id, "fill"), {
    kind: "filled", quote: pending, balance: 1000 - pending.credits,
  });
});

test("second process is refused and a crashed owner releases the lock", { timeout: processCeiling }, async (context) => {
  const game = setup(context);
  const source = `import { openEngine } from ${JSON.stringify(new URL("../src/engine/index.ts", import.meta.url).href)};
    openEngine({ dataDir: process.argv[1], now: () => ${start} });`;
  const nodeArgs = ["--input-type=module", "-e"];
  const second = spawnSync(process.execPath, [...nodeArgs, source, game.dataDir], { encoding: "utf8", timeout: processCeiling });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /already locked.*state.lock/);
  game.stop();
  const child = spawn(process.execPath, [
    ...nodeArgs, source + 'process.on("message", () => {}); process.send("locked");', game.dataDir,
  ], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  context.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  const exited = once(child, "exit");
  const [message] = await Promise.race([once(child, "message"), exited]);
  assert.equal(message, "locked");
  child.kill("SIGKILL");
  assert.deepEqual(await exited, [null, "SIGKILL"]);
  game.restart();
  assert.deepEqual(game.act("OWNER", { kind: "markets" }), []);
});

test("duplicate interaction returns the original fill and charges once", (context) => {
  const game = setup(context);
  const { id } = game.create();
  const offered = game.quote("ALICE", id, 37);
  const original = game.confirm("ALICE", offered.id, "interaction");
  const saved = readFileSync(game.path);
  assert.equal(original.kind, "filled");
  assert.deepEqual(game.confirm("ALICE", offered.id, "interaction"), original);
  assert.equal(game.balance("ALICE"), 1000 - offered.credits);
  assert.equal(game.act("ALICE", { kind: "positions" })[0].shares.YES, offered.shares);
  assert.deepEqual(readFileSync(game.path), saved);
});

test("package requires Node 22.18 or later for direct TypeScript", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(readFileSync(new URL("../../../package-lock.json", import.meta.url), "utf8"));
  assert.equal(manifest.engines.node, ">=22.18.0");
  assert.equal(lock.packages[""].engines.node, manifest.engines.node);
});

test("market art can be set by the creator or admin, persisted and cleared", (context) => {
  const game = setup(context, { adminIds: ["UENV"] });
  game.stop();
  writeFileSync(game.path, JSON.stringify({ ...parseState(readFileSync(game.path)), admins: ["UADMIN"] }));
  game.restart();
  const { id: marketId } = game.create();
  const setArt = (actor: string, art: "sun" | "rain" | null, interactionId?: string) =>
    game.act(actor, { kind: "setArt", marketId, art }, interactionId);
  assert.equal(setArt("OWNER", "sun").art, "sun");
  assert.throws(() => setArt("UENV", null), /creator or an admin/);
  assert.throws(() => setArt("UADMIN", "invalid" as "sun"), /Invalid market art/);
  assert.equal(game.market(marketId).art, "sun");
  game.act("OWNER", { kind: "market", marketId }, "market-read");
  const interactionsBefore = parseState(readFileSync(game.path)).interactions;
  assert.equal(setArt("UADMIN", "rain", "art-request").art, "rain");
  assert.deepEqual(parseState(readFileSync(game.path)).interactions, interactionsBefore);
  game.restart();
  assert.equal(game.market(marketId).art, "rain");
  assert.equal(setArt("UADMIN", null, "market-read").art, undefined);
  assert.deepEqual(parseState(readFileSync(game.path)).interactions, interactionsBefore);
  assert.equal(game.market(marketId).art, undefined);
});

test("invalid stored market and interaction art is discarded on load", (context) => {
  const game = setup(context);
  const { id } = game.create();
  game.act("OWNER", { kind: "market", marketId: id }, "read");
  const state = JSON.parse(readFileSync(game.path, "utf8"));
  state.markets[id].art = "__proto__";
  state.interactions.read.result.art = { invalid: true };
  const parsed = parseState(Buffer.from(JSON.stringify(state)));
  assert.equal(Object.hasOwn(parsed.markets[id], "art"), false);
  const savedResult = parsed.interactions.read.result;
  assert.ok(typeof savedResult === "object" && savedResult !== null);
  assert.equal(Object.hasOwn(savedResult, "art"), false);
});

const adminDetails = { reason: "  Correction  ", source: "site" } as const;

for (const winner of ["YES", "Rain"]) {
  test(`reopen and resolve restores credits for ${winner} after a sell`, (context) => {
    const game = setup(context);
    const { id } = winner === "YES" ? game.create() : game.createChoice(["Rain", "Snow", "Sun"]);
    game.trade("ALICE", id, 60, winner);
    game.trade("ALICE", id, 2, winner, "sell");
    game.trade("BOB", id, 25, winner === "YES" ? "NO" : "Snow");
    game.close(id);
    const resolved = game.resolve(id, winner);
    game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: "ALICE", delta: -game.balance("ALICE") }, "drain");
    const before = parseState(readFileSync(game.path));
    const reopen = { ...adminDetails, kind: "reopenMarket", marketId: id, expectedSettlement: resolved.settlement } as const;
    assert.throws(() => game.quote("ALICE", id, 1, winner), /not open/);
    assert.throws(() => game.act("UADMIN", { ...reopen, expectedSettlement: null }, "stale"), /Settlement changed/);
    assert.equal(game.act("UADMIN", reopen, "reopen").status, "closed");
    const reopened = parseState(readFileSync(game.path));
    assert.equal(reopened.players.ALICE.balance, -before.markets[id].positions.ALICE.shares[winner]);
    assert.throws(() => game.act("UADMIN", reopen, "again"), /resolved market/);
    assert.throws(() => game.quote("ALICE", id, 1, winner), /not open/);
    game.resolve(id, winner);
    const after = parseState(readFileSync(game.path));
    assert.deepEqual(after.players, before.players);
    assert.deepEqual(after.markets[id].positions, before.markets[id].positions);
    assert.throws(() => game.act("UADMIN", reopen, "stale-after-resolve"), /Settlement changed/);
  });
}

test("reopen keeps and lists bankruptcy, which admins can undo once", (context) => {
  const game = setup(context);
  const { id } = game.create();
  game.trade("ALICE", id, 60);
  game.trade("BOB", id, 30);
  game.close(id);
  game.resolve(id);
  game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: "ALICE", delta: -game.balance("ALICE") }, "drain");
  game.setTime(start + 1);
  game.act("ALICE", { kind: "bankrupt" });
  const legacy = parseState(readFileSync(game.path));
  const settlement = { status: "resolved", winner: "YES" } as const;
  legacy.markets[id].settlement = settlement;
  legacy.players.BOB.bankruptcyCount = 1;
  game.stop();
  writeFileSync(game.path, JSON.stringify(legacy));
  game.restart();
  game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: id, expectedSettlement: settlement }, "reopen");
  const state = parseState(readFileSync(game.path));
  const reopenAudit = state.auditLog?.[0];
  assert.ok(reopenAudit && isKnownAuditEntry(reopenAudit));
  assert.deepEqual(reopenAudit.bankruptPlayers, ["ALICE", "BOB"]);
  assert.equal(reopenAudit.settlementTimeNotRecorded, true);
  assert.equal(state.players.ALICE.bankruptcyCount, 1);
  const undo = { ...adminDetails, kind: "undoBankruptcy", playerId: "ALICE" } as const;
  const player = game.act("UADMIN", undo, "undo");
  assert.equal(player.balance, state.players.ALICE.balance - 500);
  assert.equal(player.bankruptcyCount, 0);
  assert.equal(player.bankruptcyMonth, null);
  assert.throws(() => game.act("UADMIN", undo, "again"), /No recorded bankruptcy/);
});

test("admin edit and close require valid input, and reset keeps positions and drops quotes", (context) => {
  const game = setup(context);
  const { id } = game.createChoice(["Rain", "Snow"]);
  game.trade("ALICE", id, 40, "Rain");
  const pending = game.quote("ALICE", id, 5, "Rain");
  const edit = { ...adminDetails, kind: "editMarket", marketId: id } as const;
  const before = readFileSync(game.path);
  assert.throws(() => game.act("UADMIN", edit, "noop"), /unchanged/);
  assert.throws(() => game.act("UADMIN", { ...edit, question: "New" }), /Request ID is required/);
  assert.throws(() => game.act("UADMIN", { ...edit, closeAt: start }, "past"), /future/);
  assert.throws(() => game.act("UADMIN", { ...edit, decideAt: start }, "decision-too-early"), /Decided by must be at or after betting closes/);
  assert.throws(() => game.act("UADMIN", { ...edit, closeAt: start + 3 * day }, "close-too-late"), /Decided by must be at or after betting closes/);
  assert.throws(() => game.act("OWNER", { ...edit, question: "New" }, "other"), /Admin access/);
  assert.throws(() => game.act("UADMIN", { ...edit, question: " " }, "blank"), /Question is required/);
  assert.throws(() => game.act("UADMIN", { kind: "close", marketId: id }), /Reason is required/);
  assert.throws(() => game.resolve(id, "Rain"), /Only a closed market/);
  assert.deepEqual(readFileSync(game.path), before);
  assert.equal(game.act("UADMIN", { ...adminDetails, kind: "close", marketId: id }, "close").status, "closed");
  const edited = game.act("UADMIN", { ...edit, question: "New", closeAt: start + 2 * day }, "edit");
  assert.equal(edited.status, "open");
  assert.deepEqual(edited.choices, ["Rain", "Snow"]);
  assert.throws(() => game.confirm("ALICE", pending.id), /already used or has expired/);
  const resetQuote = game.quote("ALICE", id, 5, "Rain");
  const reset = { ...adminDetails, kind: "resetPlayer", playerId: "ALICE" } as const;
  assert.equal(game.act("UADMIN", reset, "reset").balance, 1000);
  assert.throws(() => game.confirm("ALICE", resetQuote.id), /already used or has expired/);
  assert.throws(() => game.act("UADMIN", reset, "again"), /unchanged/);
  const state = parseState(readFileSync(game.path));
  assert.deepEqual(state.markets[id].positions, parseState(before).markets[id].positions);
  assert.deepEqual(state.interactions, {});
  assert.deepEqual(state.auditLog?.map(({ requestId, reason }) => [requestId, reason]),
    [["reset", "Correction"], ["edit", "Correction"], ["close", "Correction"]]);
  const decisionQuote = game.quote("ALICE", id, 5, "Rain");
  assert.equal(game.act("UADMIN", { ...edit, decideAt: start + 3 * day }, "decision-only").decideAt, new Date(start + 3 * day).toISOString());
  assert.equal(game.confirm("ALICE", decisionQuote.id).kind, "filled");
  game.close(id);
  game.resolve(id, "Rain");
  assert.throws(() => game.act("UADMIN", { ...edit, question: "Settled" }, "settled"), /already settled/);
  const { settlement } = game.voidMarket(id);
  assert.throws(() => game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: id,
    expectedSettlement: settlement }, "voided"), /resolved market/);
});

test("reopen lists an earlier bankruptcy still in effect after a later undo", (context) => {
  const game = setup(context, { allowanceAmount: 0 });
  const { id } = game.create();
  game.trade("ALICE", id, 60);
  game.close(id);
  const { settlement } = game.resolve(id);
  for (const [index, time] of [start + 1, start + 31 * day].entries()) {
    game.setTime(time);
    game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: "ALICE", delta: -game.balance("ALICE") }, `drain-${index}`);
    game.act("ALICE", { kind: "bankrupt" });
  }
  game.act("UADMIN", { ...adminDetails, kind: "undoBankruptcy", playerId: "ALICE" }, "undo");
  game.restart();
  game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: id, expectedSettlement: settlement }, "reopen");
  const saved = parseState(readFileSync(game.path));
  const reopenAudit = saved.auditLog?.[0];
  assert.ok(reopenAudit && isKnownAuditEntry(reopenAudit));
  assert.deepEqual(reopenAudit.bankruptPlayers, ["ALICE"]);
  assert.equal(saved.players.ALICE.bankruptcyCount, 1);
});

test("stored website results drop the oldest past the cap and any past 15 minutes", (context) => {
  const game = setup(context, { siteRequestLimit: 3 });
  const store = (at: number, ...requestIds: string[]) => (game.setTime(at), requestIds.forEach((requestId) => game.siteTrade("UPLAYER",
    requestId, "0".repeat(64), { kind: "confirm", quoteId: "missing" })), Object.keys(JSON.parse(readFileSync(game.path, "utf8")).siteRequests));
  assert.deepEqual([store(start, "first", "second", "third", "fourth"), store(start + 15 * 60_000, "fifth"), store(start + 15 * 60_000 + 1, "sixth")],
    [["second", "third", "fourth"], ["third", "fourth", "fifth"], ["fifth", "sixth"]]);
});

test("economy records each committed balance change and reconciles from empty state", (context) => {
  const game = setup(context, { allowancePeriod: "weekly", bankruptcyReset: 1000 });
  const snapshot = () => parseState(readFileSync(game.path));
  const expectChange = (kind: string, userId: string, amount: () => number, action: () => unknown, marketId?: string) => {
    const before = snapshot().economy?.length ?? 0;
    action();
    const state = snapshot();
    assert.deepEqual(state.economy?.slice(before).map(({ at, ...record }) => [Date.parse(at) >= start, record]),
      [[true, { kind, amount: amount(), userId, ...(marketId ? { marketId } : {}) }]]);
    assert.equal(state.economy?.reduce((sum, record) => sum + record.amount, 0),
      Object.values(state.players).reduce((sum, player) => sum + player.balance, 0));
  };
  const fixed = (amount: number) => () => amount;
  const alice = "UALICE";
  const adjust = (delta: number, id: string) =>
    game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: alice, delta }, id);
  expectChange("signup", alice, fixed(1000), () => game.balance(alice));
  expectChange("admin", alice, fixed(-80), () => adjust(-80, "deduct"));
  game.setTime(start + 7 * day);
  expectChange("allowance", alice, () => snapshot().players[alice].balance - 920, () => game.balance(alice));
  const market = game.create("UALICE").id;
  let amount = 0;
  expectChange("buy", alice, () => amount, () => { amount = -game.trade(alice, market, 100).credits; }, market);
  expectChange("sell", alice, () => amount, () => { amount = game.trade(alice, market, 10, "YES", "sell").credits; }, market);
  const position = snapshot().markets[market].positions[alice];
  game.act("UADMIN", { ...adminDetails, kind: "close", marketId: market }, "close-economy");
  game.balance("UADMIN");
  expectChange("payout", alice, fixed(position.shares.YES), () => game.act("UADMIN", { kind: "resolve", marketId: market, winner: "YES" }), market);
  const settlement = snapshot().markets[market].settlement;
  assert.ok(settlement?.status === "resolved");
  expectChange("payout", alice, fixed(-position.shares.YES), () =>
    game.act("UADMIN", { ...adminDetails, kind: "reopenMarket", marketId: market, expectedSettlement: settlement }, "reopen-economy"), market);
  expectChange("refund", alice, fixed(-position.netCredits), () => game.voidMarket(market), market);
  expectChange("admin", alice, fixed(25), () => adjust(25, "grant"));
  const balance = snapshot().players[alice].balance;
  expectChange("admin", alice, fixed(-balance), () => adjust(-balance, "drain"));
  expectChange("bankruptcy", alice, fixed(1000), () => game.act(alice, { kind: "bankrupt" }));
  expectChange("admin", alice, fixed(-1000), () =>
    game.act("UADMIN", { ...adminDetails, kind: "undoBankruptcy", playerId: alice }, "undo-economy"));
  expectChange("admin", alice, fixed(1000), () =>
    game.act("UADMIN", { ...adminDetails, kind: "resetPlayer", playerId: alice }, "reset-economy"));
});

test("economy accepts old snapshots, rejects invalid records and retains the newest 20,000 changes", (context) => {
  const game = setup(context);
  const state = parseState(readFileSync(game.path));
  assert.equal(state.economy, undefined);
  const record = { at: new Date(start).toISOString(), kind: "signup", amount: 1000, userId: "UALICE" } as const;
  assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...state, economy: [{ ...record, amount: "1000" }] }))), /economy/);
  state.economy = [{ ...record, userId: "UOLDEST" }, ...Array(19_999).fill(record)];
  writeFileSync(game.path, JSON.stringify(state));
  game.restart();
  game.balance("UNEW");
  const economy = parseState(readFileSync(game.path)).economy;
  assert.equal(economy?.length, 20_000);
  assert.equal(economy?.[0].userId, "UALICE");
  assert.equal(economy?.at(-1)?.userId, "UNEW");
});

test("economy logs the completed UTC week once across Monday ticks and restarts", (context) => {
  const game = setup(context, {}, start - 1);
  game.balance("UALICE");
  game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: "UALICE", delta: -50 }, "week-deduct");
  const lines: string[] = [];
  const tick = () => game.logEconomyWeek(line => lines.push(line));
  tick();
  game.setTime(start);
  tick();
  tick();
  game.restart();
  tick();
  assert.deepEqual(lines, ["economy week=2026-03-30 supply=950 created=+1000 destroyed=-50 by=signup:1000,admin:-50"]);
  console.info(lines[0]);
});

test("undoing the holiday party window preserves the later fills and restores matched pairs", context => {
  const notices = context.mock.fn();
  const game = setup(context, { liquidity: 100, onTradeUndo: notices }, Date.parse("2026-12-09T20:00:00Z"));
  const { id: marketId } = game.create();
  const startAt = "2026-12-09T20:31:00.000Z";
  const endAt = "2026-12-09T20:50:00.000Z";
  const fill = (minute: string, player: string, amount: number, side: string, trade: "buy" | "sell" = "buy") => {
    game.setTime(Date.parse(`2026-12-09T${minute}:00Z`));
    return game.trade(player, marketId, amount, side, trade);
  };
  const players = ["UALICE", "UBLAKE", "UCASEY"];
  const balances = players.map(game.balance);
  for (let count = 0; count < 8; count++) fill("20:31", "UALICE", 100, "NO");
  fill("20:36", "UBLAKE", 50, "YES");
  fill("20:42", "UCASEY", 50, "YES");
  fill("20:46", "UALICE", 800, "NO", "sell");
  assert.ok(fill("20:50", "UBLAKE", 50, "NO").redeemed);
  fill("20:52", "UDREW", 100, "YES");
  fill("21:06", "UELI", 20, "NO");
  for (let count = 0; count < 3; count++) fill("21:23", "UFINN", 100, "NO");
  const before = parseState(readFileSync(game.path));
  const action = { kind: "undoTrades", marketId, startAt, endAt } as const;
  assert.ok(before.flags?.[0]);
  assert.deepEqual(flaggedTradeWindow(before.flags[0], before.trades), { startAt, endAt });
  const legacyFlag = { ...before.flags[0], relatedAt: undefined };
  assert.deepEqual(flaggedTradeWindow(legacyFlag, before.trades), { startAt, endAt });
  assert.throws(() => game.act("UALICE", action), /Admin or moderator/);
  const { preview } = planTradeUndo(before, marketId, action);
  game.act("UADMIN", { kind: "adjustBalance", playerId: "UALICE", delta: 10, reason: "Fixture correction", source: "slack" }, "adjust");
  assert.throws(() => game.act("UADMIN", { ...action, preview }), /Trades or balances changed/);
  game.act("UADMIN", { kind: "adjustBalance", playerId: "UALICE", delta: -10, reason: "Fixture correction", source: "slack" }, "adjust-back");
  const afterView = game.act("UADMIN", { ...action, preview });
  const after = parseState(readFileSync(game.path));
  assert.deepEqual(players.map(player => after.players[player].balance), balances);
  const firstLater = before.trades.findIndex(trade => trade.at > endAt);
  assert.deepEqual(after.trades.slice(firstLater), before.trades.slice(firstLater));
  assert.equal(new Set(after.trades.slice(0, firstLater).map(trade => trade.undoId)).size, 1);
  assert.ok(after.trades[0].undoId);
  const market = after.markets[marketId];
  for (const player of players) {
    assert.deepEqual(market.positions[player].shares, { YES: 0, NO: 0 });
    assert.deepEqual(market.positions[player].costMicros, { YES: "0", NO: "0" });
    assert.equal(market.positions[player].netCredits, 0);
  }
  const later = ["UDREW", "UELI", "UFINN"];
  for (const player of later) assert.deepEqual(market.positions[player], before.markets[marketId].positions[player]);
  const outstanding = { YES: market.positions.UDREW.shares.YES,
    NO: market.positions.UELI.shares.NO + market.positions.UFINN.shares.NO };
  assert.deepEqual(market.outstanding, outstanding);
  const yes = priceBasisPoints(outstanding.YES - outstanding.NO, 100);
  assert.deepEqual(afterView.priceBasisPoints, { YES: yes, NO: 10_000 - yes });
  assert.deepEqual(after.economy?.slice(-3).map(record => [record.kind, record.userId, record.amount]).sort(),
    players.map(player => ["admin", player, after.players[player].balance - before.players[player].balance]).sort());
  assert.equal(after.auditLog?.[0].action, "undoTrades");
  assert.deepEqual(marketHistory(afterView, after.trades).records, before.trades.slice(firstLater));
  assert.throws(() => game.act("UADMIN", action), /No trades to undo/);
  assert.equal(notices.mock.callCount(), 1);
});

test("the flagged undo leaves a fresh losing position and an intervening player alone", context => {
  const game = setup(context, { liquidity: 100 });
  const { id: marketId } = game.create();
  const shares = Array.from({ length: 8 }, () => game.trade("UALICE", marketId, 100, "NO").shares)
    .reduce((total, bought) => total + bought, 0);
  for (const buyer of ["UBLAKE", "UCASEY"]) game.trade(buyer, marketId, 50, "YES");
  game.setTime(start + 60_000);
  game.trade("UALICE", marketId, shares, "NO", "sell");
  game.trade("UBLAKE", marketId, 50, "NO");
  const flagged = parseState(readFileSync(game.path)).flags?.[0];
  assert.ok(flagged);
  game.setTime(start + 120_000);
  const fresh = game.trade("UALICE", marketId, 100, "NO");
  game.trade("UDREW", marketId, 50, "YES");
  assert.ok(game.trade("UALICE", marketId, fresh.shares, "NO", "sell").credits < fresh.credits);
  const before = parseState(readFileSync(game.path));
  assert.deepEqual(before.flags, [flagged]);
  const window = flaggedTradeWindow(flagged, before.trades);
  const { preview } = planTradeUndo(before, marketId, window);
  game.setTime(start + 180_000);
  game.act("UADMIN", { kind: "undoTrades", marketId, ...window, preview });
  assert.deepEqual(parseState(readFileSync(game.path)).trades.slice(-3), before.trades.slice(-3));
});

test("undo refuses a window containing shares already sold after it", context => {
  const game = setup(context);
  const { id: marketId } = game.create();
  const buy = game.trade("UALICE", marketId, 100);
  game.setTime(start + 60_000);
  game.trade("UALICE", marketId, buy.shares, "YES", "sell");
  const before = readFileSync(game.path);
  const at = new Date(start).toISOString();
  assert.throws(() => game.act("UADMIN", { kind: "undoTrades", marketId, startAt: at, endAt: at }), /UALICE.*negative shares.*buy \d+ YES/);
  assert.deepEqual(readFileSync(game.path), before);
});

test("a moderator can undo a closed-market sale once the player can return the proceeds", context => {
  const game = setup(context, { liquidity: 100 });
  const { id: marketId } = game.create();
  const { id: otherMarketId } = game.create();
  const buy = game.trade("UALICE", marketId, 100);
  game.setTime(start + 60_000);
  const sale = game.trade("UALICE", marketId, buy.shares, "YES", "sell");
  while (game.balance("UALICE") > 0) game.trade("UALICE", otherMarketId, Math.min(100, game.balance("UALICE")));
  game.close(marketId);
  game.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "slack" }, "moderator");
  const at = new Date(start + 60_000).toISOString();
  const action = { kind: "undoTrades", marketId, startAt: at, endAt: at } as const;
  game.setTime(start + 60_001);
  const before = readFileSync(game.path);
  assert.throws(() => game.act("UMOD", action), /UALICE.*balance below zero.*sell \d+ YES/);
  assert.deepEqual(readFileSync(game.path), before);
  game.act("UADMIN", { kind: "adjustBalance", playerId: "UALICE", delta: sale.credits, reason: "Return proceeds", source: "slack" }, "credit");
  game.act("UMOD", action);
  const saved = parseState(readFileSync(game.path));
  assert.deepEqual(saved.markets[marketId].positions.UALICE, {
    shares: { YES: buy.shares, NO: 0 }, netCredits: -buy.credits,
    costMicros: { YES: String(buy.credits * 1_000_000), NO: "0" }, costShares: { YES: buy.shares, NO: 0 },
  });
  assert.equal(saved.auditLog?.[0].adminId, "UMOD");
  game.resolve(marketId);
  assert.throws(() => game.act("UMOD", action), /Only unsettled markets/);
});

test("undoing only a counterparty cash-out invalidates its teaming flag", context => {
  const game = setup(context, { liquidity: 100 });
  const { id: marketId } = game.create();
  const shares = Array<number>(8).fill(100).reduce((total, budget) => total + game.trade("UALICE", marketId, budget, "NO").shares, 0);
  game.trade("UBLAKE", marketId, 50, "YES");
  game.trade("UCASEY", marketId, 50, "YES");
  game.trade("UALICE", marketId, shares, "NO", "sell");
  game.setTime(start + 60_000);
  assert.ok(game.trade("UBLAKE", marketId, 50, "NO").redeemed);
  const at = new Date(start + 60_000).toISOString();
  const action = { kind: "undoTrades", marketId, startAt: at, endAt: at } as const;
  assert.throws(() => game.act("UADMIN", action), /Pick a window that has already ended/);
  game.setTime(start + 60_001);
  game.act("UADMIN", action);
  const state = parseState(readFileSync(game.path));
  const undoId = state.trades.at(-1)?.undoId;
  assert.ok(undoId);
  assert.equal(state.flags?.[0].undoId, undoId);
  assert.ok(state.trades.slice(0, -1).every(trade => trade.undoId === undefined));
});

test("a later rebuy cannot supply shares for an earlier sale", context => {
  const game = setup(context);
  const { id: marketId } = game.create();
  const buy = game.trade("UALICE", marketId, 100);
  game.setTime(start + 60_000);
  game.trade("UALICE", marketId, buy.shares, "YES", "sell");
  game.trade("UALICE", marketId, 101);
  const before = readFileSync(game.path);
  const at = new Date(start).toISOString();
  assert.throws(() => game.act("UADMIN", { kind: "undoTrades", marketId, startAt: at, endAt: at }), /UALICE.*later sell \d+ YES.*ET/);
  assert.deepEqual(readFileSync(game.path), before);
});

test("undo respects a choice market's spread limit and omits zero-credit journal rows", context => {
  const notify = context.mock.fn((_window, _question, _players) => {});
  const game = setup(context, { liquidity: 10, onTradeUndo: notify });
  const { id: marketId } = game.createChoice(["Rain", "Snow"]);
  game.trade("UALICE", marketId, 10, "Snow");
  game.setTime(start + 60_000);
  for (let count = 0; count < 50; count++) game.trade(`UBLAKE${Math.floor(count / 10)}`, marketId, count === 49 ? 90 : 100, "Rain");
  const at = new Date(start).toISOString();
  assert.throws(() => game.act("UADMIN", { kind: "undoTrades", marketId, startAt: at, endAt: at }), /choice market's share spread/);
  game.setTime(start + 120_000);
  assert.equal(game.trade("UALICE", marketId, 1, "Snow", "sell").credits, 0);
  const saleAt = new Date(start + 120_000).toISOString();
  const before = parseState(readFileSync(game.path));
  game.setTime(start + 120_001);
  game.act("UADMIN", { kind: "undoTrades", marketId, startAt: saleAt, endAt: saleAt });
  const after = parseState(readFileSync(game.path));
  assert.deepEqual(after.economy, before.economy);
  assert.deepEqual(notify.mock.calls[0].arguments[2], new Map([["UALICE", 0]]));
  const audit = after.auditLog?.[0];
  assert.ok(audit && isKnownAuditEntry(audit));
  assert.equal(audit.changes.find(change => change.field[0] === "players")?.after, 1);
});

test("settle now reverses late fills before paying and replays from its audit", context => {
  const refund = context.mock.fn(), settlement = context.mock.fn();
  let writes = 0;
  const game = setup(context, { buyFeeBasisPoints: 200, onSettleNowRefund: refund, onMarketSettlement: settlement,
    writeState: (descriptor, contents) => { writes++; writeFileSync(descriptor, contents); } });
  const { id: marketId } = game.create();
  const state = () => parseState(readFileSync(game.path));
  game.act("UALICE", { kind: "setResultDms", enabled: true });
  const early = game.trade("UALICE", marketId, 100);
  const eventAt = new Date(start + 60_000).toISOString();
  game.setTime(Date.parse(eventAt));
  const late = game.trade("UBOB", marketId, 50);
  game.setTime(start + 120_000);
  const sale = game.trade("UALICE", marketId, 10, "YES", "sell");
  const before = state();
  const plan = planSettleNow(before, marketId, "YES", eventAt);
  assert.deepEqual(plan.trades.map(trade => trade.at), [new Date(start + 120_000).toISOString(), eventAt]);
  assert.deepEqual(plan.payouts, [{ userId: "UALICE", credits: early.shares }]);
  const action = { kind: "settleNow", marketId, winner: "YES", eventAt, preview: plan.preview } as const;
  const requestId = "site:manage:settle";
  const digest = "a".repeat(64);
  const writesBefore = writes;
  const result = game.act("UADMIN", action, requestId, digest);
  const saved = state();
  assert.deepEqual([writes, saved.revision, result.status], [writesBefore + 1, before.revision! + 1, "resolved"]);
  assert.equal(saved.players.UADMIN, undefined);
  assert.equal(saved.interactions[requestId], undefined);
  const [first, second, third] = saved.trades;
  assert.deepEqual(first, before.trades[0]);
  assert.ok(second.undoId);
  assert.equal(third.undoId, second.undoId);
  const positions = saved.markets[marketId].positions;
  assert.deepEqual([positions.UALICE.shares.YES, positions.UALICE.tradeReversal, positions.UBOB.tradeReversal],
    [early.shares, -sale.credits, late.credits + late.fee!]);
  assert.equal(positions.UBOB.netCredits, 0);
  assert.ok(saved.economy?.some(record => record.userId === "UBOB" && record.fee && record.amount === late.fee));
  const audit = saved.auditLog?.filter(isKnownAuditEntry).filter(entry => entry.subject === marketId);
  assert.deepEqual(audit?.map(({ action, requestId, payout }) => [action, requestId, payout]),
    [["settleNow", `${requestId}:${digest}`, { playersPaid: 1, totalCreditsPaid: String(early.shares) }]]);
  assert.deepEqual(refund.mock.calls.map(call => call.arguments),
    [[eventAt, result.question, new Map([["UALICE", -sale.credits], ["UBOB", late.credits + late.fee!]])]]);
  assert.equal(settlement.mock.calls.length, 1);
  assert.equal(game.act("UADMIN", action, requestId, digest).status, "resolved");
  assert.deepEqual(game.readSiteManage("UADMIN", requestId, digest), { announcementFailed: false });
  assert.throws(() => game.act("UADMIN", action, requestId, "b".repeat(64)), /Interaction ID already used/);
  assert.equal(writes, writesBefore + 1);
});

test("settle now previews linked outcomes and skips an empty refund window", context => {
  const refund = context.mock.fn(), notices = context.mock.fn();
  const game = setup(context, { onSettleNowRefund: refund, onMarketDependents: notices }, start + 25_000);
  const { id: marketId } = game.create();
  const other = game.create();
  const createParlay = (question: string) => game.act("UPARLAY", { ...parlayTerms, question, decideAt: Date.parse(other.decideAt!),
    legs: [marketId, other.id].map(id => ({ marketId: id, outcome: "NO" })) });
  const parlay = createParlay(parlayTerms.question);
  const conditional = game.create("UOTHER", undefined, { marketId, outcome: "NO" });
  const eventAt = new Date(start).toISOString();
  game.trade("UPLAYER", parlay.id, 50, "NO");
  const deleted = createParlay("Deleted parlay?");
  const voided = createParlay("Voided parlay?");
  for (const linked of [deleted, voided]) game.trade("UPLAYER", linked.id, 50, "NO");
  game.act("UADMIN", { ...adminDetails, kind: "deleteMarket", marketId: deleted.id }, "delete-parlay");
  game.voidMarket(voided.id);
  const plan = planSettleNow(parseState(readFileSync(game.path)), marketId, "YES", eventAt);
  assert.deepEqual(plan.dependents.map(({ id, outcome, lateTrades }) => [id, outcome, lateTrades]).sort(),
    [[parlay.id, "no", 1], [conditional.id, "conditionVoided", 0], [voided.id, "voided", 0]].sort());
  assert.deepEqual([plan.trades.length, plan.lateParlayTrades], [0, 1]);
  const result = game.act("UADMIN", { kind: "settleNow", marketId, winner: "YES", eventAt, preview: plan.preview });
  const saved = parseState(readFileSync(game.path));
  assert.equal(saved.trades[0].undoId, undefined);
  assert.ok(!saved.auditLog?.filter(isKnownAuditEntry).find(entry => entry.subject === marketId)?.changes.some(change => change.field[0] === "undoId"));
  assert.deepEqual([result.status, saved.markets[parlay.id].settlement?.status, saved.markets[conditional.id].settlement?.status],
    ["resolved", "resolved", "voided"]);
  assert.deepEqual(notices.mock.calls.flatMap(call => call.arguments[0].changes).sort((left, right) => left.kind.localeCompare(right.kind)),
    [{ marketId: conditional.id, kind: "conditionVoided" }, { marketId: parlay.id, kind: "no" },
      { marketId: deleted.id, kind: "refresh" }, { marketId: voided.id, kind: "refresh" }]);
  assert.equal(refund.mock.callCount(), 0);
});

test("settle now refuses stale previews, bad times, removed staff, creator conflicts and spent proceeds", context => {
  const game = setup(context);
  const { id: marketId } = game.create("UADMIN");
  const eventAt = new Date(start + 60_000).toISOString();
  const early = game.trade("USELLER", marketId, 100);
  game.setTime(Date.parse(eventAt));
  game.trade("USELLER", marketId, early.shares, "YES", "sell");
  const moderator = { ...adminDetails, kind: "setModerator", userId: "UMOD" } as const;
  game.act("UADMIN", { ...moderator, enabled: true }, "grant");
  const action = { kind: "settleNow", marketId, winner: "YES", eventAt } as const;
  const snapshot = () => readFileSync(game.path);
  const preview = () => planSettleNow(parseState(snapshot()), marketId, action.winner, eventAt).preview;
  const clean = { ...action, preview: preview() };
  assert.throws(() => game.act("USELLER", clean), /Admin or moderator/);
  assert.throws(() => game.act("UMOD", { ...clean, eventAt: new Date(start + 60_001).toISOString() }), /future/);
  assert.throws(() => game.act("UMOD", { ...clean, eventAt: new Date(start - 1).toISOString() }), /before the market opened/);
  assert.throws(() => game.act("UMOD", { ...clean, winner: "MAYBE" }), /Select a winner/);
  game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: "USELLER", delta: -game.balance("USELLER") }, "spent");
  assert.throws(() => game.act("UMOD", clean), /Trades or balances changed/);
  const spent = snapshot();
  assert.throws(() => game.act("UMOD", { ...action, preview: preview() }), /USELLER would have a balance below zero/);
  assert.deepEqual(snapshot(), spent);
  game.trade("UADMIN", marketId, 50);
  assert.throws(() => game.act("UADMIN", clean), /You bet on this market/);
  game.act("UADMIN", { ...moderator, enabled: false }, "revoke");
  assert.throws(() => game.act("UMOD", clean), /Admin or moderator/);
  game.act("UADMIN", { ...adminDetails, kind: "adjustBalance", playerId: "USELLER", delta: 100 }, "restored");
  const reviewed = preview();
  game.setTime(start + day);
  assert.equal(game.act("UADMIN", { ...action, preview: reviewed }).status, "resolved");
  const audit = parseState(snapshot()).auditLog?.filter(isKnownAuditEntry)[0];
  assert.deepEqual([audit?.reason, audit?.creatorConflictFallback], ["No other admin or moderator", undefined]);
});
