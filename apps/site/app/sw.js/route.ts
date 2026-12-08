import { offlinePath } from "../../pwa.ts";

type LifetimeEvent = Event & { waitUntil(task: Promise<unknown>): void };
type NavigationEvent = Event & {
  request: Request;
  preloadResponse: Promise<Response | undefined>;
  respondWith(response: Promise<Response>): void;
};
type WorkerScope = {
  location: Location;
  registration: { navigationPreload?: { enable(): Promise<void> } };
  clients: { claim(): Promise<void> };
  addEventListener(type: "install" | "activate", listener: (event: LifetimeEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: NavigationEvent) => void): void;
};

function serveOffline(worker: WorkerScope, path: string) {
  const cachePrefix = "monyo-offline-";
  const cacheName = cachePrefix + "v2";
  const offlineUrl = new URL(path, worker.location.origin).href;

  worker.addEventListener("install", event => {
    event.waitUntil((async () => {
      const response = await fetch(new Request(offlineUrl, {
        cache: "reload", credentials: "omit", redirect: "error",
      }));
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
        throw new Error("Offline page unavailable");
      }
      const cache = await caches.open(cacheName);
      await cache.put(offlineUrl, response);
    })());
  });

  worker.addEventListener("activate", event => {
    event.waitUntil((async () => {
      const names = await caches.keys();
      await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
        .map(name => caches.delete(name)));
      await worker.registration.navigationPreload?.enable();
      await worker.clients.claim();
    })());
  });

  async function navigate(event: NavigationEvent) {
    try {
      return await event.preloadResponse ?? await fetch(event.request);
    } catch {
      const cache = await caches.open(cacheName);
      return await cache.match(offlineUrl) ?? Response.error();
    }
  }

  worker.addEventListener("fetch", event => {
    const { request } = event;
    if (!worker.registration.navigationPreload || request.method !== "GET" || request.mode !== "navigate") return;
    const { origin, pathname } = new URL(request.url);
    if (origin !== worker.location.origin || pathname.startsWith("/auth/")) return;
    event.respondWith(navigate(event));
  });
}

export function GET() {
  return new Response(`(${serveOffline})(self, ${JSON.stringify(offlinePath)});`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
