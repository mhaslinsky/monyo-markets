"use client";

import { useEffect, useState } from "react";

async function endpointHash(endpoint: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function subscriptionKey(subscription: PushSubscription, name: PushEncryptionKeyName) {
  const key = subscription.getKey(name);
  if (!key) throw new Error("Missing subscription key");
  return btoa(String.fromCharCode(...new Uint8Array(key)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

type Device = {
  registration: ServiceWorkerRegistration;
  subscription: PushSubscription | null;
  enabled: boolean;
};

export function PhoneNotifications({ csrf, publicKey, savedDevices }: {
  csrf: string;
  publicKey: string;
  savedDevices: string[];
}) {
  const [device, setDevice] = useState<Device>();
  const [homeScreenRequired, setHomeScreenRequired] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = matchMedia("(display-mode: standalone)").matches
      || ("standalone" in navigator && navigator.standalone === true);
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window) || (appleMobile && !standalone)) {
      setHomeScreenRequired(true);
      return;
    }
    let current = true;
    void (async () => {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      const enabled = !!subscription && savedDevices.includes(await endpointHash(subscription.endpoint));
      if (current) setDevice({ registration, subscription, enabled });
    })().catch(() => { if (current) setMessage("Device notifications unavailable."); });
    return () => { current = false; };
  }, [savedDevices]);

  async function toggle() {
    if (!device || pending) return;
    setPending(true);
    setMessage("");
    try {
      const { enabled, registration } = device;
      let { subscription } = device;
      if (!enabled) {
        if (await Notification.requestPermission() !== "granted") {
          setMessage("Allow notifications in your device settings.");
          return;
        }
        const existing = await registration.pushManager.getSubscription();
        if (existing) await existing.unsubscribe();
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      }
      if (!subscription) throw new Error("Missing subscription");
      const body = new URLSearchParams({ csrf, requestId: crypto.randomUUID(), endpoint: subscription.endpoint });
      if (!enabled) {
        body.set("p256dh", subscriptionKey(subscription, "p256dh"));
        body.set("auth", subscriptionKey(subscription, "auth"));
      }
      const response = await fetch("/me/push", { method: "POST", body, redirect: "error" });
      if (response.status !== 204) throw new Error("Subscription update unconfirmed");
      setDevice({ registration, subscription, enabled: !enabled });
      if (enabled) {
        await subscription.unsubscribe();
        setDevice({ registration, subscription: null, enabled: false });
      }
    } catch {
      setMessage("Could not update device notifications.");
    } finally {
      setPending(false);
    }
  }

  return <section hidden={!device && !homeScreenRequired && !message} className="mb-4 rounded-xl border border-line bg-surface px-4 py-3">
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-sm font-bold">Device notifications</p>
        <p id="phone-notifications-label" className="text-xs text-text-2">
          {homeScreenRequired ? "Add Monyo to your Home Screen first." : "Push to this device when my markets settle"}
        </p>
      </div>
      {device && <button type="button" role="switch" aria-checked={device.enabled} aria-labelledby="phone-notifications-label"
        onClick={toggle} disabled={pending}
        className="flex min-h-11 items-center gap-2 rounded-full border border-line px-3 text-xs font-bold hover:border-gold focus-visible:outline-2 focus-visible:outline-gold">
        <span aria-hidden="true" className={`flex h-5 w-9 items-center rounded-full px-0.5 ${device.enabled ? "justify-end bg-gold-fill" : "bg-surface-3"}`}>
          <span className={`size-4 rounded-full ${device.enabled ? "bg-surface" : "bg-text-2"}`} />
        </span>
        {device.enabled ? "On" : "Off"}
      </button>}
    </div>
    {message && <p role="status" className="mt-2 text-xs text-text-2">{message}</p>}
  </section>;
}
