"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { bonyoBodyLimit, bonyoFallback, bonyoHistoryLimit, bonyoMessageLimit } from "../../../../packages/site-server/src/bonyo-chat-shared.ts";
import type { BonyoTurn } from "../../../../packages/site-server/src/bonyo-chat-shared.ts";

const button = "min-h-11 min-w-11 rounded-lg px-3 font-bold focus-visible:outline-2 focus-visible:outline-hype";
const greeting = "Hey, bud. What's growing on?";

function questionBody(message: string, turns: BonyoTurn[]) {
  const history = turns.slice(-bonyoHistoryLimit);
  for (;;) {
    const body = JSON.stringify({ message, history });
    if (new TextEncoder().encode(body).length <= bonyoBodyLimit || history.length === 0) return body;
    history.splice(0, 2);
  }
}

function ChatPanel({ close }: { close: () => void }) {
  const [turns, setTurns] = useState<BonyoTurn[]>([]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const title = useId();

  useEffect(() => {
    const panel = dialog.current!;
    const viewport = window.visualViewport;

    function positionPanel() {
      const visible = window.visualViewport;
      const height = visible?.height ?? window.innerHeight;
      const inset = Math.max(0, window.innerHeight - height - (visible?.offsetTop ?? 0));
      panel.style.setProperty("--bonyo-keyboard-inset", `${inset}px`);
      panel.style.setProperty("--bonyo-visible-height", `${height}px`);
      if (inset > 0) panel.style.setProperty("--bonyo-bottom-padding", "12px");
      else panel.style.removeProperty("--bonyo-bottom-padding");
    }

    viewport?.addEventListener("resize", positionPanel);
    viewport?.addEventListener("scroll", positionPanel);
    window.addEventListener("resize", positionPanel);
    panel.showModal();
    positionPanel();
    input.current?.focus({ preventScroll: true });
    return () => {
      viewport?.removeEventListener("resize", positionPanel);
      viewport?.removeEventListener("scroll", positionPanel);
      window.removeEventListener("resize", positionPanel);
      panel.close();
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [turns, pending]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const body = questionBody(text, turns);
    setMessage("");
    setTurns(current => [...current, { role: "player", text }]);
    setPending(true);
    input.current?.focus();
    let reply = bonyoFallback;
    try {
      const response = await fetch("/bonyo/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, body, signal: controller.signal,
      });
      if (response.ok || response.status === 429) {
        const result = await response.json();
        if (typeof result?.reply === "string") reply = result.reply;
      }
    } catch {
      if (controller.signal.aborted) return;
    }
    if (controller.signal.aborted) return;
    setTurns(current => [...current, { role: "bonyo", text: reply }]);
    setPending(false);
    request.current = null;
  }

  function dismiss() {
    dialog.current?.close();
    close();
  }

  return <dialog ref={dialog} aria-labelledby={title} onCancel={event => { event.preventDefault(); dismiss(); }}
    className="pointer-events-auto fixed inset-x-0 top-auto bottom-[var(--bonyo-keyboard-inset,0px)] m-0 max-h-[min(32rem,calc(var(--bonyo-visible-height,85dvh)-12px))] w-full max-w-none overflow-hidden rounded-t-2xl border border-line bg-surface p-0 text-text shadow-card backdrop:bg-black/40 wide:inset-x-auto wide:top-[105px] wide:right-[max(24px,calc((100vw-1240px)/2+24px))] wide:bottom-auto wide:max-h-[calc(100dvh-120px)] wide:w-[360px] wide:rounded-2xl">
    <div className="flex max-h-[inherit] flex-col gap-2 p-3 pb-[var(--bonyo-bottom-padding,max(12px,env(safe-area-inset-bottom)))] wide:pb-[max(12px,env(safe-area-inset-bottom))]">
      <div className="flex max-wide:shrink-0 items-center justify-between">
        <h2 id={title} className="px-1 text-lg font-black">Ask Bonyo</h2>
        <button type="button" className={`${button} cursor-pointer border-0 bg-transparent text-text-2 hover:bg-surface-2`} onClick={dismiss}>Close</button>
      </div>
      <div ref={scroll} role="log" tabIndex={0} aria-label="Conversation" className="min-h-[clamp(0px,calc(var(--bonyo-visible-height,100dvh)-10rem),5rem)] space-y-2 overflow-y-auto overscroll-contain wide:min-h-20">
        <p className="mr-6 rounded-xl bg-surface-2 px-3 py-2">{greeting}</p>
        {turns.map(({ role, text }, index) => <p key={index} className={`rounded-xl px-3 py-2 whitespace-pre-wrap wrap-anywhere ${role === "player"
          ? "ml-6 bg-hype/15" : "mr-6 bg-surface-2"}`}><span className="sr-only">{role === "player" ? "You: " : "Bonyo: "}</span>{text}</p>)}
        {pending && <p className="px-3 py-2 text-text-2">Bonyo’s thinking…</p>}
      </div>
      <form onSubmit={send} className="flex max-wide:shrink-0 gap-2">
        <input ref={input} value={message} onChange={event => setMessage(event.target.value)}
          aria-label="Question for Bonyo" maxLength={bonyoMessageLimit} autoComplete="off"
          placeholder="Ask a question" className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-base focus-visible:outline-2 focus-visible:outline-hype" />
        <button type="submit" disabled={pending || !message.trim()}
          className={`${button} border border-hype bg-hype/15 disabled:opacity-50`}>Send</button>
      </form>
    </div>
  </dialog>;
}

export function BonyoChat({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" aria-label="Ask Bonyo" aria-haspopup="dialog" aria-expanded={open}
      className="pointer-events-auto absolute right-[var(--bonyo-right)] top-0 h-full min-h-11 w-[calc(var(--bonyo-height)*0.8)] min-w-11 cursor-pointer rounded-lg border-0 bg-transparent p-0 focus-visible:outline-2! focus-visible:-outline-offset-2! focus-visible:outline-hype!"
      onClick={() => setOpen(true)}>{children}</button>
    {open && <ChatPanel close={() => { setOpen(false); trigger.current?.focus(); }} />}
  </>;
}
