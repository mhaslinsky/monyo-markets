import assert from "node:assert/strict";
import test from "node:test";
import { easternDay, installPath, snoozedToday } from "../apps/site/app/install-path.ts";

const browser = { standalone: false, dismissed: false, appleMobile: false, installElement: false, installFunction: false, deferredPrompt: false };

test("the installed app never shows the card, whatever install paths exist", () => {
  assert.equal(installPath({ ...browser, standalone: true, appleMobile: true, installElement: true, installFunction: true, deferredPrompt: true }), undefined);
});

test("Close or an install attempt keeps the card closed for the tab on every path", () => {
  assert.equal(installPath({ ...browser, dismissed: true, appleMobile: true, installElement: true, installFunction: true, deferredPrompt: true }), undefined);
  assert.equal(installPath({ ...browser, dismissed: true, deferredPrompt: true }), undefined);
  assert.equal(installPath({ ...browser, dismissed: true, appleMobile: true }), undefined);
});

test("the browser install element wins over every other path", () => {
  assert.equal(installPath({ ...browser, installElement: true, installFunction: true, deferredPrompt: true }), "element");
});

test("navigator.install is used when the element is missing", () => {
  assert.equal(installPath({ ...browser, installFunction: true, deferredPrompt: true }), "api");
});

test("a saved beforeinstallprompt gives an Install button", () => {
  assert.equal(installPath({ ...browser, deferredPrompt: true }), "prompt");
});

test("iPhone without an install API gets the Share instructions", () => {
  assert.equal(installPath({ ...browser, appleMobile: true }), "ios");
});

test("a browser with no install path gets no card", () => {
  assert.equal(installPath(browser), undefined);
});

test("Not today lasts until midnight Eastern, not midnight UTC", () => {
  const lateEvening = Date.parse("2026-12-14T04:30:00Z");
  assert.equal(easternDay(lateEvening), "2026-12-13");
  assert.ok(snoozedToday("2026-12-13", lateEvening));
  assert.ok(snoozedToday("2026-12-13", Date.parse("2026-12-14T04:59:59Z")));
  assert.ok(!snoozedToday("2026-12-13", Date.parse("2026-12-14T05:00:00Z")));
});

test("a missing or old snooze does not hide the card", () => {
  const now = Date.parse("2026-12-13T18:00:00Z");
  assert.ok(!snoozedToday(null, now));
  assert.ok(!snoozedToday("2026-12-12", now));
  assert.ok(!snoozedToday("not a date", now));
});
