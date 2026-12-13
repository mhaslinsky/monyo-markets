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
const snoozeKey = "monyo-install-snoozed";

function readSnooze() {
  try {
    return localStorage.getItem(snoozeKey);
  } catch {
    return null;
  }
}

export function InstallCard() {
  const [path, setPath] = useState<InstallPath>();
  const deferred = useRef<DeferredPrompt | undefined>(undefined);
  const element = useRef<HTMLElement>(null);

  useEffect(() => {
    function choose() {
      deferred.current = (window as { monyoInstallPrompt?: DeferredPrompt }).monyoInstallPrompt;
      if (snoozedToday(readSnooze(), Date.now())) return;
      setPath(installPath({
        standalone: isStandalone(),
        appleMobile: isAppleMobile(),
        installElement: "HTMLInstallElement" in window,
        installFunction: typeof (navigator as { install?: unknown }).install === "function",
        deferredPrompt: Boolean(deferred.current),
      }));
    }
    function hide() { setPath(undefined); }
    choose();
    addEventListener(installPromptEvent, choose);
    addEventListener("appinstalled", hide);
    return () => {
      removeEventListener(installPromptEvent, choose);
      removeEventListener("appinstalled", hide);
    };
  }, []);

  useEffect(() => {
    const install = element.current;
    if (!install) return;
    function hide() { setPath(undefined); }
    install.addEventListener("promptaction", hide);
    return () => install.removeEventListener("promptaction", hide);
  }, [path]);

  if (!path) return null;

  async function install() {
    if (path === "api") {
      // A rejection means the player closed the browser's dialog, so the card stays.
      await (navigator as { install?: () => Promise<unknown> }).install?.().then(() => setPath(undefined), () => {});
      return;
    }
    const prompt = deferred.current;
    deferred.current = undefined;
    setPath(undefined);
    await prompt?.prompt();
  }

  function notToday() {
    try {
      localStorage.setItem(snoozeKey, easternDay(Date.now()));
    } catch {
      // Without storage it still hides for this page view.
    }
    setPath(undefined);
  }

  return <section aria-label="Install Monyo" className="mb-3 flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 wide:px-4">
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
    <button type="button" aria-label="Close" onClick={() => setPath(undefined)}
      className="flex size-11 shrink-0 items-center justify-center self-start rounded-full border-0 bg-transparent text-text-2 hover:text-text focus-visible:outline-2 focus-visible:outline-gold">
      <span aria-hidden="true" className="text-lg leading-none">×</span>
    </button>
  </section>;
}
