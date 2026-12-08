import { workerPath } from "../../pwa.ts";

function registerWorker(path: string) {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(path).catch(error => {
      console.warn("Couldn't register the offline worker.", error);
    });
  }
}

export function GET() {
  return new Response(`(${registerWorker})(${JSON.stringify(workerPath)});`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
