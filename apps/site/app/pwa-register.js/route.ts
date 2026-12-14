import { installPromptEvent, workerPath } from "../../pwa.ts";
import { cardMayShow, easternDay, installStorageKeys, readStorage } from "../install-path.ts";

function registerWorker(path: string, promptEvent: string, keys: typeof installStorageKeys, rule: {
  cardMayShow: typeof cardMayShow; easternDay: typeof easternDay; readStorage: typeof readStorage;
}) {
  // Chrome can fire this before the page hydrates, so keep it for the install card.
  addEventListener("beforeinstallprompt", event => {
    // Chrome's own install offer stays unless the card will replace it.
    if (rule.cardMayShow({
      pathname: location.pathname,
      snoozedDay: rule.readStorage(() => localStorage, keys.snoozed),
      dismissed: rule.readStorage(() => sessionStorage, keys.dismissed),
      today: rule.easternDay(Date.now()),
    })) event.preventDefault();
    Object.assign(window, { monyoInstallPrompt: event });
    dispatchEvent(new Event(promptEvent));
  });
  addEventListener("appinstalled", () => Reflect.deleteProperty(window, "monyoInstallPrompt"));
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(path).catch(error => {
      console.warn("Couldn't register the offline worker.", error);
    });
  }
}

export function GET() {
  const rule = `{cardMayShow:${cardMayShow},easternDay:${easternDay},readStorage:${readStorage}}`;
  return new Response(`(${registerWorker})(${JSON.stringify(workerPath)},${JSON.stringify(installPromptEvent)},${JSON.stringify(installStorageKeys)},${rule});`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
