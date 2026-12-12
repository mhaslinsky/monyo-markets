import { appIcons, appName, offlinePath } from "../../pwa.ts";

type LifetimeEvent = Event & { waitUntil(task: Promise<unknown>): void };
type NavigationEvent = Event & {
  request: Request;
  preloadResponse: Promise<Response | undefined>;
  respondWith(response: Promise<Response>): void;
};
type PushEvent = LifetimeEvent & { data: { json(): unknown } | null };
type NotificationClick = LifetimeEvent & { notification: Notification };
type WindowClient = {
  url: string;
  navigate(url: string): Promise<WindowClient | null>;
  focus(): Promise<WindowClient>;
};
type WorkerScope = {
  location: Location;
  skipWaiting(): Promise<void>;
  registration: {
    navigationPreload?: { enable(): Promise<void> };
    showNotification(title: string, options: NotificationOptions): Promise<void>;
  };
  clients: {
    claim(): Promise<void>;
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<WindowClient[]>;
    openWindow(url: string): Promise<WindowClient | null>;
  };
  addEventListener(type: "install" | "activate", listener: (event: LifetimeEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: NavigationEvent) => void): void;
  addEventListener(type: "push", listener: (event: PushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (event: NotificationClick) => void): void;
};

function serveOffline(worker: WorkerScope, path: string) {
  const cachePrefix = "monyo-offline-";
  const cacheName = cachePrefix + "v2";
  const offlineUrl = new URL(path, worker.location.origin).href;

  worker.addEventListener("install", event => {
    event.waitUntil((async () => {
      const response = await fetch(new Request(offlineUrl, {
        cache: "reload", credentials: "same-origin", redirect: "error",
      }));
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
        throw new Error("Offline page unavailable");
      }
      const cache = await caches.open(cacheName);
      await cache.put(offlineUrl, response);
      await worker.skipWaiting();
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

function receiveResults(worker: WorkerScope, title: string, icon: string) {
  function marketUrl(value: unknown) {
    if (typeof value !== "string") return;
    try {
      const url = new URL(value, worker.location.origin);
      if (url.origin === worker.location.origin
          && /^\/markets\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(url.pathname)) return url.href;
    } catch {
      return;
    }
  }

  worker.addEventListener("push", event => {
    let payload;
    try {
      payload = event.data?.json();
    } catch {
      return;
    }
    if (!payload || typeof payload !== "object" || !("body" in payload) || typeof payload.body !== "string"
      || !("url" in payload)) return;
    const url = marketUrl(payload.url);
    if (url) event.waitUntil(worker.registration.showNotification(title, { body: payload.body, icon, data: url }));
  });

  worker.addEventListener("notificationclick", event => {
    event.notification.close();
    const url = marketUrl(event.notification.data);
    if (!url) return;
    event.waitUntil((async () => {
      const tabs = await worker.clients.matchAll({ type: "window", includeUncontrolled: true });
      const marketTab = tabs.find(tab => tab.url === url);
      if (marketTab) return marketTab.focus();
      if (tabs[0]) {
        const navigated = await tabs[0].navigate(url).catch(() => null);
        if (navigated) return navigated.focus();
      }
      return worker.clients.openWindow(url);
    })());
  });
}

export function GET() {
  return new Response(`(${serveOffline})(self, ${JSON.stringify(offlinePath)});
(${receiveResults})(self, ${JSON.stringify(appName)}, ${JSON.stringify(appIcons[0].src)});`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
