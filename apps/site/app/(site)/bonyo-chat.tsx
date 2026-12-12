"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { redemptionLines, tradeFeeRows } from "../../../../packages/contract/src/trade-receipt.ts";
import { bonyoBodyLimit, bonyoFallback, bonyoHistoryLimit, bonyoMessageLimit } from "../../../../packages/site-server/src/bonyo-chat-shared.ts";
import type { BonyoBetCard, BonyoTurn } from "../../../../packages/site-server/src/bonyo-chat-shared.ts";
import { ParlayLegOutcome } from "./parlay-leg-outcome.tsx";

const button = "min-h-11 min-w-11 rounded-lg px-3 font-bold focus-visible:outline-2 focus-visible:outline-hype";
const greeting = "Hey, bud. What's growing on?";
const number = new Intl.NumberFormat("en-US");
const price = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });

function credits(amount: number, formatter = number) {
  const count = formatter.format(amount);
  return `${count} ${count === "1" ? "credit" : "credits"}`;
}

function questionBody(message: string, turns: BonyoTurn[]) {
  const history = turns.slice(-bonyoHistoryLimit);
  for (;;) {
    const body = JSON.stringify({ message, history, feeAware: true });
    if (new TextEncoder().encode(body).length <= bonyoBodyLimit || history.length === 0) return body;
    history.splice(0, 2);
  }
}

function BetCard({ card, disabled, decide, dismiss }: {
  card: BonyoBetCard;
  disabled: boolean;
  decide: (decision: "yes" | "no", token: string) => void;
  dismiss: () => void;
}) {
  const refreshed = card.kind === "quote" && card.refreshed;
  const [ready, setReady] = useState(!refreshed);
  useEffect(() => {
    if (!refreshed) return;
    const timer = window.setTimeout(() => setReady(true), 1000);
    return () => window.clearTimeout(timer);
  }, [refreshed]);
  return <section aria-label={card.kind === "filled" ? "Bet filled" : "Confirm bet"}
    className="rounded-xl border border-hype/50 bg-surface-2 p-3 wrap-anywhere">
    <h3 className="font-black">{card.kind === "filled" ? "Bet filled" : card.refreshed ? "Quote refreshed" : "Place this bet?"}</h3>
    <p className="mt-1 font-semibold">{card.question}</p>
    {card.condition && <p className="mt-1 text-sm">Only if{" "}
      <a className="font-bold underline" href={`/markets/${encodeURIComponent(card.condition.marketId)}`} onClick={dismiss}>
        {card.condition.question ?? "the linked market"}</a> resolves <strong className="wrap-normal">{card.condition.outcome}</strong>
    </p>}
    {card.legs && <ul className="parlay-legs m-0 mt-1 text-sm" role="list">
      {card.legs.map(leg => <li key={leg.marketId}>
        <ParlayLegOutcome outcome={leg.outcome} />
        <span><a className="font-bold underline" href={`/markets/${encodeURIComponent(leg.marketId)}`} onClick={dismiss}>
          {leg.question ?? "Linked market"}
        </a>{" · "}<span className="capitalize">{leg.status === "met" ? "hit" : leg.status}</span></span>
      </li>)}
    </ul>}
    <dl className="my-2 grid grid-cols-[fit-content(50%)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <dt>Side</dt><dd className="choice-name" title={card.side}>{card.side}</dd>
      <dt>Amount</dt><dd>{credits(card.amount)}</dd>
      <dt>Price per share</dt><dd>{credits(card.credits / card.shares, price)}</dd>
      {card.fee ? tradeFeeRows(card).map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)
        : <><dt>Cost</dt><dd>{credits(card.credits)}</dd></>}
      <dt className="choice-name" title={card.side}>Pays if {card.side} wins</dt><dd>{credits(Math.max(0, card.shares - (card.redeemed ?? 0)))}</dd>
      {card.kind === "filled" && <><dt>Balance</dt><dd>{credits(card.balance)}</dd></>}
    </dl>
    {redemptionLines(card).map(line => <p key={line} className="mb-1 text-sm">{line}</p>)}
    {card.kind === "filled" ? <a className="inline-flex min-h-11 items-center font-bold underline" href={`/markets/${card.marketId}`}
      onClick={dismiss}>View market</a> : <div className="flex gap-2">
      <button type="button" className={`${button} border border-hype bg-hype/15 disabled:opacity-50`} disabled={disabled || !ready}
        onClick={() => decide("yes", card.token)}>Yes</button>
      <button type="button" className={`${button} border border-line bg-surface hover:bg-surface-2 disabled:opacity-50`} disabled={disabled}
        onClick={() => decide("no", card.token)}>No</button>
    </div>}
  </section>;
}

function useConversation() {
  const [turns, setTurns] = useState<BonyoTurn[]>([]);
  const [pending, setPending] = useState<"chat" | "bet" | null>(null);
  const [card, setCard] = useState<BonyoBetCard>();
  const request = useRef(false);

  async function post(body: string, kind: "chat" | "bet") {
    request.current = true;
    setPending(kind);
    let reply = kind === "chat" ? bonyoFallback : "Couldn't check the bet. Try again.";
    try {
      const response = await fetch("/bonyo/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
      });
      if (response.status === 401) {
        setCard(undefined);
        setTurns([{ role: "bonyo", text: "Your session ended. Sign in again." }]);
        return;
      }
      if (kind === "bet" && (response.status === 403 || response.status === 409)) setCard(undefined);
      if (response.headers.get("content-type")?.startsWith("application/json")) {
        const result: { reply?: string; card?: BonyoBetCard } = await response.json();
        if (typeof result?.reply === "string") reply = result.reply;
        if (result.card || (kind === "bet" && response.ok)) setCard(result.card);
        if (result.card && response.ok) reply = "";
      }
    } catch {
      reply = kind === "chat" ? bonyoFallback : "Couldn't check the bet. Try again.";
    } finally {
      setPending(null);
      request.current = false;
    }
    if (reply) setTurns(current => [...current, { role: "bonyo", text: reply }]);
  }

  function ask(text: string) {
    if (request.current) return;
    setTurns(current => [...current, { role: "player", text }]);
    void post(questionBody(text, turns), "chat");
  }

  function decide(decision: "yes" | "no", token: string) {
    if (!request.current) void post(JSON.stringify({ decision, token, feeAware: true }), "bet");
  }

  return { turns, pending, card, ask, decide };
}

function ChatPanel({ close, conversation }: { close: () => void; conversation: ReturnType<typeof useConversation> }) {
  const { turns, pending, card, ask, decide } = conversation;
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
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
    };
  }, []);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [turns, pending, card]);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text || pending) return;
    setMessage("");
    input.current?.focus();
    ask(text);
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
        {card && <BetCard key={card.kind === "quote" ? card.token : card.kind} card={card}
          disabled={pending !== null} dismiss={dismiss} decide={decide} />}
        {pending && <p className="px-3 py-2 text-text-2">{pending === "chat" ? "Bonyo’s thinking…" : "Checking bet…"}</p>}
      </div>
      <form onSubmit={send} className="flex max-wide:shrink-0 gap-2">
        <input ref={input} value={message} onChange={event => setMessage(event.target.value)}
          aria-label="Question for Bonyo" maxLength={bonyoMessageLimit} autoComplete="off"
          placeholder="Ask a question" className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-base focus-visible:outline-2 focus-visible:outline-hype" />
        <button type="submit" disabled={pending !== null || !message.trim()}
          className={`${button} border border-hype bg-hype/15 disabled:opacity-50`}>Send</button>
      </form>
    </div>
  </dialog>;
}

export function BonyoChat({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const conversation = useConversation();
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" aria-label="Ask Bonyo" aria-haspopup="dialog" aria-expanded={open}
      className="pointer-events-auto absolute right-[var(--bonyo-right)] top-0 h-full min-h-11 w-[calc(var(--bonyo-height)*0.8)] min-w-11 cursor-pointer rounded-lg border-0 bg-transparent p-0 focus-visible:outline-2! focus-visible:-outline-offset-2! focus-visible:outline-hype!"
      onClick={() => setOpen(true)}>{children}</button>
    {open && <ChatPanel conversation={conversation} close={() => { setOpen(false); trigger.current?.focus(); }} />}
  </>;
}
