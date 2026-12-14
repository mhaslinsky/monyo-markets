"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { colorModeAttribute, colorModeKey, colorModes, forcedColorMode, storedColorMode } from "../../color-mode.ts";
import type { ColorMode } from "../../color-mode.ts";
import { readStorage } from "../../install-path.ts";
import { Icon } from "../../site-icons.tsx";

const modeLabels: Record<ColorMode, string> = { light: "Light", dark: "Dark", system: "System" };
const focusRing = "focus-visible:outline-2 focus-visible:outline-gold";

function saveColorMode(mode: ColorMode) {
  const forced = forcedColorMode(mode);
  try {
    if (forced) localStorage.setItem(colorModeKey, forced);
    else localStorage.removeItem(colorModeKey);
  } catch {}
  if (forced) document.documentElement.setAttribute(colorModeAttribute, forced);
  else document.documentElement.removeAttribute(colorModeAttribute);
}

function Appearance() {
  const [mode, setMode] = useState<ColorMode>("system");
  useEffect(() => setMode(storedColorMode(readStorage(() => localStorage, colorModeKey))), []);
  return <fieldset className="m-0 rounded-xl border border-line bg-surface px-4 py-3">
    <legend className="float-left mb-2 text-sm font-bold">Appearance</legend>
    <div className="clear-both grid grid-cols-3 gap-1 rounded-full bg-surface-3 p-1">
      {colorModes.map(choice => <label key={choice}
        className={`flex min-h-11 cursor-pointer items-center justify-center rounded-full text-xs font-bold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-gold ${mode === choice ? "bg-surface text-text shadow-card" : "text-text-2"}`}>
        <input type="radio" name="color-mode" value={choice} checked={mode === choice} className="sr-only"
          onChange={() => { setMode(choice); saveColorMode(choice); }} />
        {modeLabels[choice]}
      </label>)}
    </div>
  </fieldset>;
}

export function ProfileSettings({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const panel = dialog.current;
    // A route hidden by Back keeps its state, so an open modal would leave the visible page inert.
    return () => panel?.close();
  }, []);
  return <>
    <button type="button" aria-label="Settings" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
      className={`absolute top-2 right-2 z-10 grid size-11 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-text-2 hover:bg-surface-2 hover:text-text [&_.i]:size-5 ${focusRing}`}>
      <Icon name="settings" />
    </button>
    <dialog ref={dialog} aria-labelledby={title}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-line bg-surface-2 p-0 text-text shadow-card backdrop:bg-black/40">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <h2 id={title} className="text-lg font-black">Settings</h2>
          <button type="button" onClick={() => dialog.current?.close()}
            className={`min-h-11 min-w-11 cursor-pointer rounded-lg border-0 bg-transparent px-3 font-bold text-text-2 hover:bg-surface-3 ${focusRing}`}>Close</button>
        </div>
        {children}
        <Appearance />
      </div>
    </dialog>
  </>;
}
