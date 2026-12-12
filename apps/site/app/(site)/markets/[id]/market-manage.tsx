import { activeMarketDependents, AUDIT_REASON_LIMIT, deleteMarketParlayRefusal, deleteMarketPrompt, isAdminId, linkState, MARKET_NOTE_LIMIT, planSettleNow, planTradeUndo, tradeUndoTime } from "@monyo-markets/contract";
import type { Market, ResolvePlayer, SettleNow, State, TradeWindow } from "@monyo-markets/contract";
import { easternDateTime, hasStaffAccess, MANAGE_COOKIE, marketControls, marketPath } from "@monyo-markets/site-server";
import type { protectedSession } from "../../../../auth.ts";
import { marketManagement } from "../../../../manage.ts";
import { Player } from "../../player.tsx";
import { Icon } from "../../lobby-cards.tsx";
import { ParlayPreview } from "../../parlay-preview.tsx";
import { EventTimeField } from "./event-time-field.tsx";

type Access = Extract<ReturnType<typeof protectedSession>, { userId: string }>;
const button = "btn btn-ghost border-0 font-[inherit]";
const danger = `${button} bg-no-tint! text-no!`;
const field = "w-full rounded-[10px] border border-line bg-surface p-2 font-[inherit] text-inherit";
const summary = "cursor-pointer py-2 text-sm font-bold";
const sheet = "absolute top-full right-0 z-20 max-w-[calc(100vw-32px)] rounded-[12px] border border-line-2 bg-surface p-3.5 [box-shadow:var(--shadow)]";

function DependentSettlementPreview({ markets, marketId, decision }: {
  markets: State["markets"]; marketId: string; decision: { kind: "resolve"; winner: string } | { kind: "void" | "deleteMarket" };
}) {
  const settlement: Market["settlement"] = decision.kind === "resolve"
    ? { status: "resolved", winner: decision.winner } : { status: "voided" };
  const projected = { [marketId]: { settlement } };
  const dependents = activeMarketDependents(Object.values(markets), marketId)
    .filter(({ condition }) => condition && linkState(condition, projected) !== "met");
  return <>
    <ParlayPreview markets={markets} marketId={marketId} settlement={settlement} />
    {dependents.length > 0 && <div className="rounded-[10px] bg-no-tint p-2.5 text-sm wrap-anywhere">
      <p className="m-0 font-bold text-no">These markets will be voided</p>
      <ul className="m-0 mt-1 grid list-disc gap-1 pl-4">
        {dependents.map(dependent => <li key={dependent.id}>
          <a className="underline" href={marketPath(dependent.id)}>{dependent.question}</a>
          {dependent.settlement?.status === "resolved" && <strong className="block text-no">Payouts will be taken back</strong>}
        </li>)}
      </ul>
    </div>}
  </>;
}

function SettlementPreview({ plan, displayPlayer }: { plan: ReturnType<typeof planSettleNow>; displayPlayer: ResolvePlayer }) {
  return <>
    <h3 className="m-0 text-sm font-extrabold">Payouts</h3>
    {plan.payouts.length ? <ul className="m-0 grid max-h-40 gap-1 overflow-y-auto pl-5">
      {plan.payouts.map(({ userId, credits }) => <li key={userId}><Player player={displayPlayer(userId)} nameOnly /> · {credits} credits</li>)}
    </ul> : <p className="m-0">No winning shares.</p>}
    {plan.dependents.length > 0 && <>
      <h3 className="m-0 text-sm font-extrabold">Linked markets</h3>
      <ul className="m-0 pl-5">
        {plan.dependents.map(({ id, question, outcome, settled, lateTrades }) => <li key={id}>
          <a className="underline" href={marketPath(id)}>{question}</a>
          {" · "}{outcome === "conditionVoided" || outcome === "voided" && !settled ? "Will be voided"
            : settled ? "Already settled" : outcome === "pending" ? "Waiting for other legs" : `Will pay ${outcome.toUpperCase()}`}
          {lateTrades > 0 ? ` · Late trades: ${lateTrades}` : ""}
        </li>)}
      </ul>
    </>}
    <p className="m-0">Late parlay trades: {plan.lateParlayTrades}{plan.lateParlayTrades > 0 && ". Parlay trades stay in place."}</p>
  </>;
}

export function ManageMarket({ access, displayPlayer, market, state, now, initiallyOpen }: {
  access: Access; displayPlayer: ResolvePlayer; market: Market; state: State; now: number; initiallyOpen: boolean;
}) {
  const management = marketManagement();
  const viewer = { session: access.session, userId: access.userId, marketId: market.id };
  const panel = management.panel(viewer, access.cookies.get(MANAGE_COOKIE));
  const controls = marketControls(state, market, access.userId, now);
  const hasControls = controls.resolve || controls.void || controls.close || controls.exclude
    || controls.clearCreatorBetLock || controls.undoTrades || controls.setMarketNote || controls.deleteMarket || controls.settleNow;
  const action = `${marketPath(market.id)}/manage`;
  const csrf = <input type="hidden" name="csrf" value={management.csrf(access.session)} />;
  const hidden = (kind: string, requestId: string = management.requestId()) => <>
    {csrf}<input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="request" value={requestId} />
  </>;
  const decision = panel?.decision;
  const deletionRefusal = controls.deleteMarket && decision?.kind === "deleteMarket"
    ? deleteMarketParlayRefusal(state.markets, market.id) : undefined;
  const pending = decision && controls[decision.kind] && !deletionRefusal ? panel : undefined;
  const undo = controls.undoTrades && panel?.undo ? panel : undefined;
  const settle = panel?.settle && (controls.settleNow || controls.resolve && hasStaffAccess(state, access.userId)) ? panel : undefined;
  const review = settle ?? undo;
  const reviewPlan = review?.settle ?? review?.undo;
  const outcomes = (market.choices ?? ["YES", "NO"]).map(choice => <option key={choice} value={choice}>{choice}</option>);
  const { members } = access.directory;
  const people = controls.exclude
    ? [...new Set([...members].filter(isAdminId).concat(market.excludedIds))]
      .map(displayPlayer)
      .sort((left, right) => left.name.localeCompare(right.name))
    : [];

  const message = deletionRefusal ?? panel?.notice;
  const notice = message && <p role="status" className="m-0 rounded-[10px] bg-no-tint p-3 text-sm font-bold text-no">{message}</p>;
  if (!hasControls) return notice ? <div className="relative"><div className={`${sheet} w-[300px]`}>{notice}</div></div> : null;

  return <details id="manage-market" open={initiallyOpen || Boolean(pending || review || notice)} className="relative shrink-0 scroll-mt-28">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[12px] font-extrabold text-text-2 wide:text-[13px]">
      <Icon name="lock" />Manage market
      <span aria-hidden="true">⌄</span>
    </summary>
    <div className={`${sheet} ${review ? "w-[480px]" : "w-[300px]"}`}>
      {notice}
      {review && reviewPlan ? <div className="grid gap-2">
        <UndoReview state={state} marketId={market.id} review={reviewPlan} now={now} displayPlayer={displayPlayer}>
          <form method="post" action={action}>
            {hidden(settle ? "settleNow" : "undoTrades", review.requestId)}
            <input type="hidden" name="confirmation" value={review.proof} />
            <button className={danger}>{settle ? "Confirm settlement" : "Confirm undo"}</button>
          </form>
        </UndoReview>
        <form method="post" action={action}>
          {csrf}<input type="hidden" name="kind" value="cancel" /><button className={button}>Cancel</button>
        </form>
      </div> : pending?.decision ? <div className="grid gap-2">
        <p className="m-0 text-sm font-bold">
          {pending.decision.kind === "resolve" ? `Resolve with ${pending.decision.winner} as winner?`
            : pending.decision.kind === "deleteMarket" ? deleteMarketPrompt : "Void this market?"}
        </p>
        {pending.decision.kind === "void" && <p className="m-0 text-sm text-text-2">All trades will be reversed.</p>}
        <DependentSettlementPreview markets={state.markets} marketId={market.id} decision={pending.decision} />
        <div className="flex flex-wrap gap-2">
          <form method="post" action={action}>
            {hidden(pending.decision.kind, pending.requestId)}
            {pending.decision.kind === "resolve" && <input type="hidden" name="winner" value={pending.decision.winner} />}
            {pending.decision.kind === "deleteMarket" && <input type="hidden" name="reason" value={pending.decision.reason} />}
            <input type="hidden" name="confirmation" value={pending.proof} />
            <button className={pending.decision.kind === "resolve" ? button : danger}>
              {pending.decision.kind === "resolve" ? "Confirm resolution"
                : pending.decision.kind === "deleteMarket" ? "Confirm delete" : "Confirm void"}
            </button>
          </form>
          <form method="post" action={action}>
            {csrf}<input type="hidden" name="kind" value="cancel" /><button className={button}>Cancel</button>
          </form>
        </div>
      </div> : <div className="grid gap-2">
        {controls.setMarketNote && <details>
          <summary className={summary}>Status note</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("setMarketNote")}
            <label className="grid w-full gap-1 text-sm">Note
              <input name="text" type="text" maxLength={MARKET_NOTE_LIMIT} defaultValue={market.note?.text} className={field}
                aria-describedby="market-note-hint" />
            </label>
            <small id="market-note-hint" className="text-text-2">Leave blank to clear.</small>
            <button className={button}>Save note</button>
          </form>
        </details>}
        {controls.resolve && <details>
          <summary className={summary}>Resolve</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("resolve")}
            <label className="grid w-full gap-1 text-sm">Winner
              <select name="winner" required defaultValue="" className={field}>
                <option value="" disabled>Select a winner</option>
                {outcomes}
              </select>
            </label>
            <button className={button}>Review resolution</button>
          </form>
        </details>}
        {controls.settleNow && <details open={initiallyOpen}>
          <summary className={summary}>Settle now</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("settleNow")}
            <label className="grid w-full gap-1 text-sm">Winner
              <select name="winner" required defaultValue="" className={field}>
                <option value="" disabled>Select a winner</option>
                {outcomes}
              </select>
            </label>
            <EventTimeField fieldClass={field} buttonClass={button} />
            <button className={button}>Review settlement</button>
          </form>
        </details>}
        {controls.close && (controls.closeReason ? <details>
          <summary className={summary}>Close betting</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("close")}
            <label className="grid w-full gap-1 text-sm">Reason
              <input name="reason" required maxLength={AUDIT_REASON_LIMIT} className={field} />
            </label>
            <button className={button}>Close betting</button>
          </form>
        </details> : <form method="post" action={action}>
          {hidden("close")}<button className={button}>Close betting</button>
        </form>)}
        {controls.clearCreatorBetLock && <details>
          <summary className={summary}>Clear creator’s no-bet pledge</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("clearCreatorBetLock")}
            <label className="grid w-full gap-1 text-sm">Reason
              <input name="reason" required maxLength={AUDIT_REASON_LIMIT} className={field} />
            </label>
            <button className={button}>Clear pledge</button>
          </form>
        </details>}
        {controls.exclude && <details>
          <summary className={summary}>Who can’t bet</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("exclude")}
            <div className="grid max-h-48 w-full gap-1 overflow-auto rounded-[10px] border border-line p-2">
              {people.map(player => <label key={player.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={`exclude-${player.id}`} defaultChecked={market.excludedIds.includes(player.id)} />
                <Player player={player} nameOnly noLink />
              </label>)}
            </div>
            <button className={button}>Save exclusions</button>
          </form>
        </details>}
        {controls.undoTrades && <details>
          <summary className={summary}>Undo trades in this window</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("undoTrades")}
            <label className="grid w-full gap-1 text-sm">Start (ET)
              <input type="datetime-local" name="start" required className={field} />
            </label>
            <label className="grid w-full gap-1 text-sm">Through minute (ET)
              <input type="datetime-local" name="end" required defaultValue={easternDateTime(now - 60_000)} className={field} />
            </label>
            <button className={button}>Review trades</button>
          </form>
        </details>}
        {controls.void && <form method="post" action={action} className="border-t border-line pt-2">
          {hidden("void")}<button className={danger}>Void market</button>
        </form>}
        {controls.deleteMarket && <details>
          <summary className={summary}>Delete market</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("deleteMarket")}
            <label className="grid w-full gap-1 text-sm">Reason
              <input name="reason" required maxLength={AUDIT_REASON_LIMIT} className={field} />
            </label>
            <button className={danger}>Review deletion</button>
          </form>
        </details>}
      </div>}
    </div>
  </details>;
}

function UndoReview({ state, marketId, review, now, displayPlayer, children }: {
  state: State; marketId: string; review: (TradeWindow & { preview: string }) | Omit<SettleNow, "kind" | "marketId">; now: number;
  displayPlayer: ResolvePlayer; children: React.ReactNode;
}) {
  try {
    const settle = "eventAt" in review ? review : undefined;
    const plan = "eventAt" in review
      ? { ...planSettleNow(state, marketId, review.winner, review.eventAt, now), kind: "settleNow" as const }
      : { ...planTradeUndo(state, marketId, review), kind: "undoTrades" as const };
    const { trades, players, conflicts, preview } = plan;
    if (preview !== review.preview) throw new Error("Trades or balances changed. Review again.");
    return <section className="grid gap-2 text-sm" aria-label={settle ? "Review settlement" : "Review trade undo"}>
      <h2 className="m-0 text-base font-extrabold">{settle ? `Settle with ${settle.winner} as winner?` : `Undo ${trades.length} trades?`}</h2>
      <p className="m-0">{"eventAt" in review ? `It happened at ${tradeUndoTime(review.eventAt)} ET`
        : `${tradeUndoTime(review.startAt)} to ${tradeUndoTime(review.endAt)} ET`}</p>
      {settle && <h3 className="m-0 text-sm font-extrabold">Trades to undo ({trades.length})</h3>}
      <ul className="m-0 grid max-h-52 gap-1 overflow-y-auto pl-5">
        {trades.map((trade, index) => <li key={index}>
          <Player player={displayPlayer(trade.userId)} nameOnly /> · {trade.trade} {trade.shares} {trade.side} · {trade.credits} credits
          {trade.fee ? ` · Fee: ${trade.fee} ${trade.fee === 1 ? "credit" : "credits"}` : ""}
          {trade.redeemed ? ` · ${trade.redeemed} pairs cashed out` : ""} · {tradeUndoTime(trade.at)} ET
        </li>)}
      </ul>
      {players.size > 0 && <h3 className="m-0 text-sm font-extrabold">Balance changes</h3>}
      <ul className="m-0 grid max-h-40 gap-1 overflow-y-auto pl-5">
        {Array.from(players, ([id, { delta, balance }]) => <li key={id}><Player player={displayPlayer(id)} nameOnly />
          {" · "}{delta > 0 ? "+" : ""}{delta} credits{settle ? ` · Balance after undo: ${balance}` : ""}</li>)}
      </ul>
      {plan.kind === "settleNow" && <SettlementPreview plan={plan} displayPlayer={displayPlayer} />}
      {conflicts.length ? <>
        <ul className="m-0 pl-5 text-no">{conflicts.map(conflict => <li key={conflict}>{conflict}</li>)}</ul>
        <p className="m-0">{settle ? "Have an admin adjust the account or void the market." : "Widen the window or adjust the affected accounts."}</p>
      </> : children}
    </section>;
  } catch (error) {
    return <p role="status" className="m-0 text-sm text-no">{error instanceof Error ? error.message : "Could not review trades."}</p>;
  }
}
