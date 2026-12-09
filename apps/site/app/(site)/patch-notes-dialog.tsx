"use client";

import { useEffect, useId, useRef } from "react";
import type { PatchNote } from "@monyo-markets/site-server";
import { PatchNoteList } from "./patch-note-list.tsx";

const button = "min-h-11 min-w-11 cursor-pointer rounded-lg px-3 font-bold focus-visible:outline-2 focus-visible:outline-hype";

function acknowledge(noteId: number, csrf: string) {
  void fetch("/me/patch-notes", {
    method: "POST", body: new URLSearchParams({ noteId: String(noteId), csrf }), keepalive: true,
  }).catch(() => {});
}

export function PatchNotesDialog({ newestId, entries, csrf }: {
  newestId: number; entries?: readonly PatchNote[]; csrf: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const notes = useRef<HTMLDivElement>(null);
  const gotIt = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const attempted = useRef(false);
  const title = useId();

  useEffect(() => {
    if (attempted.current) return;
    if (!entries) {
      attempted.current = true;
      acknowledge(newestId, csrf);
      return;
    }
    const panel = dialog.current!;
    const active = document.activeElement;
    previousFocus.current = active instanceof HTMLElement && active !== document.body && active !== document.documentElement
      ? active : document.querySelector("main");
    panel.showModal();
    gotIt.current?.focus({ preventScroll: true });
    return () => panel.close();
  }, [entries, newestId, csrf]);

  function dismiss() {
    dialog.current?.close();
    previousFocus.current?.focus({ preventScroll: true });
    if (attempted.current) return;
    attempted.current = true;
    acknowledge(newestId, csrf);
  }

  if (!entries) return null;
  return <dialog ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onKeyDown={event => {
      if (event.key !== "Tab") return;
      const targets = [close.current, notes.current, gotIt.current];
      const index = targets.findIndex(target => target === event.target);
      const next = (index + (event.shiftKey ? -1 : 1) + targets.length) % targets.length;
      event.preventDefault();
      targets[next]?.focus();
    }}
    className="pointer-events-auto fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-line bg-surface p-0 text-text shadow-card backdrop:bg-black/40">
    <div className="flex max-h-[inherit] flex-col gap-3 p-4">
      <div className="flex shrink-0 items-center justify-between">
        <h2 id={title} className="text-lg font-black">What’s new</h2>
        <button ref={close} type="button" className={`${button} border-0 bg-transparent text-text-2 hover:bg-surface-2`} onClick={dismiss}>Close</button>
      </div>
      <div ref={notes} tabIndex={0} className="min-h-0 overflow-y-auto overscroll-contain rounded-xl bg-surface-2 p-3">
        <PatchNoteList entries={entries} />
      </div>
      <button ref={gotIt} type="button" className={`${button} shrink-0 self-end border border-hype bg-hype/15`} onClick={dismiss}>Got it</button>
    </div>
  </dialog>;
}
