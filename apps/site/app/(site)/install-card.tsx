"use client";

import { useEffect, useRef, useState } from "react";
import type { DetailedHTMLProps, HTMLAttributes } from "react";
import { installPromptEvent } from "../../pwa.ts";
import { Bonyo } from "../bonyo.tsx";
import { isAppleMobile, isStandalone } from "../device-mode.ts";
import { easternDay, installPath, snoozedToday } from "../install-path.ts";
import type { InstallPath } from "../install-path.ts";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      install: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}

type DeferredPrompt = Event & { prompt(): Promise<void> };
type PromptWindow = Window & { monyoInstallPrompt?: DeferredPrompt };
const snoozeKey = "monyo-install-snoozed";
const dismissedKey = "monyo-install-dismissed";

function readStorage(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    // Without storage the card still hides for this page view.
  }
}

export function InstallCard() {
  const [path, setPath] = useState<InstallPath>();
  const element = useRef<HTMLElement>(null);

  function dismiss() {
    writeStorage(() => sessionStorage, dismissedKey, "1");
    setPath(undefined);
  }

  useEffect(() => {
    function choose() {
      if (snoozedToday(readStorage(() => localStorage, snoozeKey), Date.now())) return;
      setPath(installPath({
        standalone: isStandalone(),
        dismissed: readStorage(() => sessionStorage, dismissedKey) !== null,
        appleMobile: isAppleMobile(),
        installElement: "HTMLInstallElement" in window,
        installFunction: typeof (navigator as { install?: unknown }).install === "function",
        deferredPrompt: Boolean((window as PromptWindow).monyoInstallPrompt),
      }));
    }
    choose();
    addEventListener(installPromptEvent, choose);
    addEventListener("appinstalled", dismiss);
    return () => {
      removeEventListener(installPromptEvent, choose);
      removeEventListener("appinstalled", dismiss);
    };
  }, []);

  useEffect(() => {
    const install = element.current;
    if (!install) return;
    install.addEventListener("promptaction", dismiss);
    install.addEventListener("promptdismiss", dismiss);
    return () => {
      install.removeEventListener("promptaction", dismiss);
      install.removeEventListener("promptdismiss", dismiss);
    };
  }, [path]);

  if (!path) return null;

  async function install() {
    dismiss();
    if (path === "api") {
      await (navigator as { install?: () => Promise<unknown> }).install?.().catch(() => {});
      return;
    }
    // A beforeinstallprompt event can prompt only once.
    const prompt = (window as PromptWindow).monyoInstallPrompt;
    Reflect.deleteProperty(window, "monyoInstallPrompt");
    await prompt?.prompt().catch(() => {});
  }

  function notToday() {
    writeStorage(() => localStorage, snoozeKey, easternDay(Date.now()));
    setPath(undefined);
  }

  return <section aria-label="Install Monyo" className="mt-4 flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 wide:px-4">
    <Bonyo face />
    <div className="min-w-0 flex-1">
      <p className="text-sm font-bold">Put me on your home screen. I get lonely in a tab.</p>
      {path === "ios" && <p className="mt-0.5 text-xs text-text-2">Tap Share, then Add to Home Screen.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {path === "element" && <install ref={element} />}
        {(path === "api" || path === "prompt") && <button type="button" className="btn btn-slack min-h-9! px-3! text-xs!" onClick={install}>Install</button>}
        <button type="button" className="btn btn-ghost min-h-9! px-3! text-xs!" onClick={notToday}>Not today</button>
      </div>
    </div>
    <button type="button" aria-label="Close" onClick={dismiss}
      className="flex size-11 shrink-0 items-center justify-center self-start rounded-full border-0 bg-transparent text-text-2 hover:text-text focus-visible:outline-2 focus-visible:outline-gold">
      <span aria-hidden="true" className="text-lg leading-none">×</span>
    </button>
  </section>;
}
