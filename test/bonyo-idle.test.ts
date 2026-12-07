import assert from "node:assert/strict";
import test from "node:test";
import { createBonyoIdleTimer } from "../apps/site/app/bonyo-idle-timer.ts";

test("Bonyo waits eight seconds, then uses gaps from 25 to 60 seconds", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const random = mock.method(Math, "random", () => 0);
  const play = mock.fn();
  const idle = createBonyoIdleTimer(play, () => 0);
  idle.update(true, false);
  mock.timers.tick(7_999);
  assert.equal(play.mock.callCount(), 0);
  mock.timers.tick(1);
  assert.equal(play.mock.callCount(), 1);
  for (const [gap, sample] of [[25_000, 0], [60_000, 0.999999]] as const) {
    random.mock.mockImplementation(() => sample);
    idle.finish();
    const calls = play.mock.callCount();
    mock.timers.tick(gap - 1);
    assert.equal(play.mock.callCount(), calls);
    mock.timers.tick(1);
    assert.deepEqual(play.mock.calls.slice(calls).map(call => call.arguments), [["idle"]]);
  }
});

test("Bonyo pauses out of view and never starts with reduced motion", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const play = mock.fn();
  const idle = createBonyoIdleTimer(play, () => 0);
  idle.update(true, true);
  mock.timers.tick(60_000);
  assert.equal(play.mock.callCount(), 0);
  idle.update(true, false);
  mock.timers.tick(5_000);
  idle.update(false, false);
  mock.timers.tick(60_000);
  assert.equal(play.mock.callCount(), 0);
  idle.update(true, false);
  mock.timers.tick(2_999);
  assert.equal(play.mock.callCount(), 0);
  mock.timers.tick(1);
  idle.update(true, true);
  mock.timers.tick(60_000);
  assert.deepEqual(play.mock.calls.map(call => call.arguments), [["idle"], [null]]);
});

test("disposing Bonyo during a play restores the still", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const play = mock.fn();
  const idle = createBonyoIdleTimer(play, () => 0);
  idle.update(true, false);
  mock.timers.tick(8_000);
  idle.dispose();
  assert.deepEqual(play.mock.calls.map(call => call.arguments), [["idle"], [null]]);
});

test("Bonyo picks a clip independently for each slot", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  mock.method(Math, "random", () => 0);
  const samples = [0.49, 0.5, 0.5, 0];
  const play = mock.fn();
  const idle = createBonyoIdleTimer(play, () => samples.shift()!);
  idle.update(true, false);
  mock.timers.tick(8_000);
  for (let slot = 0; slot < 3; slot += 1) {
    idle.finish();
    mock.timers.tick(25_000);
  }
  assert.deepEqual(play.mock.calls.map(call => call.arguments[0]), [
    "idle", null, "coin-flip", null, "coin-flip", null, "idle",
  ]);
});
