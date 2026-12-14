import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { cardMayShow, easternDay, installPath } from "../apps/site/app/install-path.ts";
import { GET as registerScript } from "../apps/site/app/pwa-register.js/route.ts";

const browser = { standalone: false, appleMobile: false, installElement: false, installFunction: false, deferredPrompt: false };

test("the installed app never shows the card, whatever install paths exist", () => {
  assert.equal(installPath({ ...browser, standalone: true, appleMobile: true, installElement: true, installFunction: true, deferredPrompt: true }), undefined);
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

const lobby = { pathname: "/", snoozedDay: null, dismissed: null, today: "2026-12-13" };

test("the card shows only on the lobby, and Close or an install attempt keeps it closed for the tab", () => {
  assert.ok(cardMayShow(lobby));
  assert.ok(!cardMayShow({ ...lobby, pathname: "/markets/m1" }));
  assert.ok(!cardMayShow({ ...lobby, dismissed: "1" }));
});

test("Not today lasts until midnight Eastern, not midnight UTC", () => {
  assert.equal(easternDay(Date.parse("2026-12-14T04:59:59Z")), "2026-12-13");
  assert.equal(easternDay(Date.parse("2026-12-14T05:00:00Z")), "2026-12-14");
  assert.ok(!cardMayShow({ ...lobby, snoozedDay: "2026-12-13" }));
  assert.ok(cardMayShow({ ...lobby, snoozedDay: "2026-12-12" }));
});

test("the register script keeps Chrome's install offer unless the lobby card can replace it", async () => {
  const source = await registerScript().text();
  const throwing = { getItem() { throw new Error("blocked"); } };
  for (const [pathname, local, session, held] of [
    ["/", {}, {}, true], ["/markets/m1", {}, {}, false], ["/", { "monyo-install-snoozed": easternDay(Date.now()) }, {}, false],
    ["/", {}, { "monyo-install-dismissed": "1" }, false], ["/", throwing, throwing, true],
  ] as const) {
    const listeners = new Map<string, (event: object) => void>();
    const context = vm.createContext({ location: { pathname }, navigator: {}, Event, Intl, Date, Object, Reflect,
      localStorage: "getItem" in local ? local : { getItem: (key: string) => (local as Record<string, string>)[key] ?? null },
      sessionStorage: "getItem" in session ? session : { getItem: (key: string) => (session as Record<string, string>)[key] ?? null },
      addEventListener: (name: string, listener: (event: object) => void) => listeners.set(name, listener), dispatchEvent() {} });
    context.window = context;
    vm.runInContext(source, context);
    let prevented = false;
    const event = { preventDefault() { prevented = true; } };
    listeners.get("beforeinstallprompt")!(event);
    assert.equal(prevented, held, `${pathname} ${JSON.stringify(local)} ${JSON.stringify(session)}`);
    assert.equal(context.monyoInstallPrompt, event, "the card still gets the event");
  }
});
