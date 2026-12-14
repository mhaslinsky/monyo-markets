import { installPromptEvent, workerPath } from "../../pwa.ts";

function registerWorker(path: string, promptEvent: string) {
  // Chrome can fire this before the page hydrates, so keep it for the install card.
  addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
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
  return new Response(`(${registerWorker})(${JSON.stringify(workerPath)},${JSON.stringify(installPromptEvent)});`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
