import assert from "node:assert/strict";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import { GET } from "../../apps/site/app/site.js/route.ts";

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

test("the served countdown ticks, flashes in the final hour, and stops before displaying all zeros", async () => {
  const body = await GET().text();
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

test("the served countdown leaves incomplete clocks untouched", async () => {
  const body = await GET().text();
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
