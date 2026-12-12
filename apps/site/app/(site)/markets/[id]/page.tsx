import {
  canUseCreatorFallback, eastern, findEvent, getEntry, leadingOutcomes, linkState, marketPageEntry, moderatorDecisionNotice, marketSlackLink,
  oddsPercent, outcomes, payout, ranked, relativeTime, status,
} from "@monyo-markets/contract";
import type { LobbyMarket, Market, State } from "@monyo-markets/contract";
import { actionCsrf, CREATE_NOTICE_COOKIE, createAnnouncementNotice, marketPath, tradeForms } from "@monyo-markets/site-server";
import { cardArtDrawing } from "@monyo-markets/site-server/lobby-card-art";
import Link from "next/link";
import { cache, Suspense } from "react";
import { Player } from "../../player.tsx";
import { Icon, livePill, MarketKindTag, oddsShine } from "../../lobby-cards.tsx";
import { LobbyCountdown } from "../../lobby-countdown.tsx";
import { MarketActivity, MarketRules, MarketStats, PositionCard } from "./market-cards.tsx";
import { ManageMarket } from "./market-manage.tsx";
import { MarketNoteLine } from "../../market-note.tsx";
import { Flame } from "./market-flame.tsx";
import { TradePanel, TradeReceipt } from "./market-trade.tsx";
import { OddsChart } from "./odds-chart.tsx";

import { readSitePage } from "../../../../site-page-request.ts";
import { RefreshOnShow } from "../../../refresh-on-show.tsx";
import { ShellData } from "../../../site-frame.tsx";
import { EventChip } from "../../../event-links.tsx";
import { TermInfo } from "../../term-info.tsx";
import { PageMain } from "../../page-main.tsx";
import { ChoiceOddsRow } from "../../choice-odds-row.tsx";
import { ParlayLegOutcome } from "../../parlay-leg-outcome.tsx";

type RouteProps = { params: Promise<{ id: string }>; searchParams: Promise<{ manage?: string }> };
type MarketProps = { id: string };

const readMarketRender = cache(async (id: string) => {
  const { access, market, config, now, display, displayPlayer, missing, trade, panel, showCosmetics } = await readSitePage();
  if (missing) throw new Error("Missing market snapshot checked by proxy");
  if (!access) return { display };
  if (market?.stored.id !== id) throw new Error("Missing market snapshot checked by proxy");
  const { state, stored } = market;
  const entry = marketPageEntry(stored, now, state.trades);
  return {
    display, access, displayPlayer, state, stored, now, entry, manage: Boolean(config.action), workspaceUrl: config.slackWorkspaceUrl,
    announcementNotice: createAnnouncementNotice(config.secret, () => now, access.cookies.get(CREATE_NOTICE_COOKIE), access.session, id),
    trade, panel, showCosmetics, open: entry.status !== "locked",
  };
});

export async function generateMetadata({ params }: RouteProps) {
  const snapshot = await readMarketRender((await params).id);
  return snapshot.entry ? { title: `${snapshot.entry.market.question} · Monyo Markets` } : {};
}

function Countdown({ entry }: { entry: LobbyMarket }) {
  const { market, status, remaining } = entry;
  const close = Date.parse(market.closeAt);
  if (status === "locked") {
    const label = market.status === "resolved" ? "Resolved" : market.status === "voided" ? "Voided"
      : Number.isFinite(remaining) ? relativeTime(entry) : "Closed";
    return <span className="flex items-center gap-1.5 text-text-2"><Icon name="lock" />{label}</span>;
  }
  if (!Number.isFinite(close)) return null;
  const closeAt = new Date(close).toISOString();
  return <div className={status === "live" ? "clock-calm" : undefined}>
    <LobbyCountdown key={closeAt} closeAt={closeAt} remaining={remaining} label={relativeTime(entry)}
      date={`${eastern.format(close)} ET`}><TermInfo term="closes" className="flex" /></LobbyCountdown>
  </div>;
}

function MarketStatus({ market, status }: LobbyMarket) {
  if (market.settlement?.status === "resolved") return <span className="pill pill-locked h-auto! min-h-6 max-w-full py-1 whitespace-normal!">
    <span className="choice-name">{market.settlement.winner} won</span>
  </span>;
  if (market.settlement?.status === "voided") return <span className="pill pill-locked">Voided</span>;
  if (status === "locked") return <span className="pill pill-locked"><Icon name="lock" />Awaiting result</span>;
  if (status === "soon") return <span className="pill pill-soon"><Flame />Closing soon</span>;
  return livePill;
}

function MarketCondition({ market, markets, now }: { market: Market; markets: State["markets"]; now: number }) {
  const { condition, settlement } = market;
  if (!condition) return null;
  const parent = getEntry(markets, condition.marketId);
  if (parent?.deletedAt) return <p className="mt-3 text-sm text-text-2">Condition market deleted.</p>;
  let note;
  if (settlement?.status === "voided") {
    if (settlement.voidCause === "condition") note = "Condition not met";
  } else if (!parent) {
    note = "Linked market unavailable";
  } else {
    const result = linkState(condition, markets);
    note = {
      pending: status(parent, now) === "open" ? "Betting open" : "Awaiting result",
      met: "Condition met", missed: "Condition missed", voided: "Linked market voided",
    }[result];
    if (parent.settlement?.status === "resolved") note = `Resolved ${parent.settlement.winner} · ${note}`;
  }
  return <div className="mt-3 grid gap-1 rounded-[10px] border border-line bg-surface p-3 text-sm">
    <p><strong>Only if</strong>{" "}<Link className="font-bold underline" href={marketPath(encodeURIComponent(condition.marketId))}>
      {parent?.question ?? "Linked market"}</Link> resolves <strong>{condition.outcome}</strong></p>
    {note && <p className="font-bold text-text-2">{note}</p>}
  </div>;
}

async function MarketOdds({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  if (!snapshot.entry) return null;
  const { market, status } = snapshot.entry;
  if (market.status === "voided") {
    return <div className="mk-void mt-4 rounded-[12px] border border-line-2 bg-locked-tint p-4">
      <strong className="block text-[18px]">Voided</strong><p className="text-text-2">All trades reversed</p></div>;
  }
  const odds = market.choices ? ranked(market) : outcomes(market);
  const leaders = market.choices ? leadingOutcomes(market) : [];
  const final = status === "locked";
  let offset = 0;
  return <div className={`bigodds${final ? " is-final" : ""} mt-4 grid grid-cols-2 gap-2.5 max-wide:bg-odds-glow wide:mt-[22px] wide:gap-3.5`}>
    {market.choices ? <div className="ch-list">{odds.map(({ label, price, color }, index) =>
      <ChoiceOddsRow key={label} label={label} price={price} color={color} favorite={leaders.length === 1 && label === leaders[0]}
        final={final} showPayoutInfo={!final && index === 0} />)}</div> : odds.map(({ label, price, color }) => <div className={`tile tile-${color} tile-lg ${oddsShine}`} key={label}>
      <span className="tile-l"><span className="tile-side">{label}</span>
        <span className="tile-mult">{final ? "final" : `pays ${payout(price)}`}{!final && label === "YES" && <TermInfo term="payout" />}</span></span>
      <span className="tile-px">{oddsPercent(price)}<small>%</small></span>
    </div>)}
    <svg className="bar" viewBox="0 0 10000 7" preserveAspectRatio="none" aria-hidden="true">
      {odds.map(({ price, color }) => {
        const start = offset;
        offset += price;
        return <rect key={color} className={`odds-fill ${color}`} x={start} width={price} height="7" />;
      })}
    </svg>
    {!market.choices && <p className="col-span-full text-[13px] text-text-2">Crowd says <b className="text-yes">{oddsPercent(market.priceBasisPoints.YES)}% YES</b></p>}
  </div>;
}

async function SlackAction({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  const forms = snapshot?.trade ? tradeForms(snapshot.trade, () => snapshot.now) : undefined;
  const { panel } = snapshot;
  const link = snapshot.entry && !snapshot.entry.market.deletedAt && marketSlackLink(snapshot.entry, snapshot.access.userId, snapshot.workspaceUrl);
  if (snapshot?.trade && forms && snapshot.open) {
    const { access: { session, userId }, state, entry, now, trade: secret } = snapshot;
    const quote = panel?.kind === "quote" ? panel.quote : undefined;
    return <>
      <TradePanel market={entry.market} balance={getEntry(state.players, userId)?.balance ?? 1000} state={panel}
        csrf={actionCsrf(secret).token(session)} quoteToken={forms.token(session, id)}
        confirmToken={quote && forms.token(session, id, quote.id)} remaining={quote ? quote.expiresAt - now : 0} />
      {link && <a className="mt-2.5 flex items-center justify-center gap-1.5 text-[13px] font-bold text-text-2 no-underline hover:underline [&_.i]:size-3.5"
        href={link.href}><Icon name="slack" />Open in Slack</a>}
    </>;
  }
  return link && <div className="wide:rounded-[16px] wide:border wide:border-line wide:bg-action-glow wide:p-4">
    <TradeReceipt state={panel} className="mb-3" />
    <a className={`btn ${link.canBet ? "btn-slack" : "btn-ghost"} btn-xl w-full`} href={link.href}>
      <Icon name="slack" />{link.canBet ? "Bet in Slack" : "Open in Slack"}
    </a><p className="hidden wide:mt-2.5 wide:block wide:text-center wide:text-[12px] wide:text-text-2">Opens the market post in Slack</p>
  </div>;
}

async function ViewerPositions({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  if (!snapshot.entry) return null;
  const { access, stored, entry } = snapshot;
  return <PositionCard market={entry.market} holding={getEntry(stored.positions, access.userId)} sell={Boolean(snapshot.trade && snapshot.open)} />;
}

async function OddsHistory({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  return snapshot.entry && <OddsChart market={snapshot.entry.market} trades={snapshot.state.trades} />;
}

const back = <Link className="inline-flex min-h-11 items-center pr-3 text-[14px] font-extrabold text-text-2 no-underline" href="/">‹ Markets</Link>;
const crumbs = "-mt-1.5 -mb-2 flex items-center justify-between wide:col-1 wide:row-1";
const question = "mk-q text-[29px]/[1.08] font-black tracking-[-.025em] italic wide:text-[40px]";
const hero = ["mk-hero wide:col-1 wide:row-2 wide:rounded-[20px] wide:border wide:border-line wide:bg-hero-glow",
  "wide:px-7 wide:pt-[26px] wide:pb-6 wide:[box-shadow:var(--shadow)]"].join(" ");
const stack = "grid min-w-0 gap-3.5";

async function MarketContent({ params, searchParams }: RouteProps) {
  const { id } = await params;
  const snapshot = await readMarketRender(id);
  if (!snapshot.entry) return <ShellData display={snapshot.display} />;
  const { display, entry, access, displayPlayer } = snapshot;
  const { market } = entry;
  const creator = displayPlayer(market.creatorId);
  const { art, drawing } = cardArtDrawing(market);
  const event = findEvent(snapshot.state, snapshot.stored.eventId);
  return <><ShellData display={display} />
    <div className={`${crumbs} gap-2`}>{back}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <MarketStatus {...entry} /><MarketKindTag market={market} />
      </div>
      {snapshot.manage && <ManageMarket access={access} displayPlayer={displayPlayer} market={snapshot.stored} state={snapshot.state} now={snapshot.now}
        initiallyOpen={(await searchParams).manage === "1"} />}
    </div>
    <section className={hero}>
      {market.deletedBy && <p className="mb-3 rounded-[10px] bg-no-tint wide:-mx-[18px] wide:first:-mt-4 px-3 py-2.5 font-bold text-no" role="status">
        Deleted by <Player player={displayPlayer(market.deletedBy)} nameOnly />{market.deletionReason && `: ${market.deletionReason}`}
      </p>}
      {snapshot.announcementNotice && <p className="mb-3 rounded-[10px] bg-no-tint wide:-mx-[18px] wide:first:-mt-4 px-3 py-2.5 font-bold text-no" role="status">
        {snapshot.announcementNotice}
      </p>}
      <div className="market-sleeve wide:-mx-[18px] wide:first:-mt-4">
        <div className="relative z-1 min-w-0">{event && <EventChip event={event} />}
          <h1 className={`${question} text-balance wrap-anywhere`}>{market.question}</h1></div>
        <svg className="market-art" data-market-art={art} viewBox="0 0 100 100" aria-hidden="true" focusable="false"
          dangerouslySetInnerHTML={{ __html: drawing }} />
      </div>
      {market.note && <MarketNoteLine note={market.note} />}
      <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-3 wide:justify-between">
        <div className="mk-creator inline-flex min-h-12 items-center gap-2.5 rounded-[14px] border border-line bg-surface py-1.5 pr-2.5 pl-1.5">
          {!creator.departed && <Player player={creator} avatarOnly cosmetics />}
          <span><small className="block text-[11px] font-extrabold tracking-[.08em] text-text-2 uppercase">Created by</small>
            <b className="block text-[14.5px]"><Player player={creator} nameOnly cosmetics /></b></span>
        </div>
        <Countdown entry={entry} />
      </div>
      <MarketCondition market={snapshot.stored} markets={snapshot.state.markets} now={snapshot.now} />
      {snapshot.stored.legs && <section className="mt-3 rounded-[10px] bg-surface-2 px-3 py-2.5" aria-label="Parlay legs">
        <p className="m-0 font-bold">Settles from its legs</p>
        <ul className="parlay-legs m-0 mt-1 text-sm" role="list">
          {snapshot.stored.legs.map(leg => {
            const linked = getEntry(snapshot.state.markets, leg.marketId);
            if (linked?.deletedAt) return <li key={leg.marketId}>Linked market deleted</li>;
            const result = linkState(leg, snapshot.state.markets);
            return <li key={leg.marketId}>
              <ParlayLegOutcome outcome={leg.outcome} />
              <span className="min-w-0">
                <Link className="font-bold underline" href={marketPath(encodeURIComponent(leg.marketId))}>
                  {linked?.question ?? "Linked market"}
                </Link>{" · "}<span className="capitalize">{result === "met" ? "hit" : result}</span>
              </span>
            </li>;
          })}
        </ul>
      </section>}
      {!snapshot.stored.legs && !market.settlement && market.creatorHasBet && !canUseCreatorFallback(snapshot.state, market.creatorId) && <p className="mt-3 rounded-[10px] bg-locked-tint px-3 py-2.5 font-bold text-text-2">
        {moderatorDecisionNotice}
      </p>}
      <Suspense fallback={null}><MarketOdds id={id} /></Suspense>
    </section>
    <aside className={`mk-rail ${stack} wide:sticky wide:top-[122px] wide:col-2 wide:row-[1/span_3]`}>
      <Suspense fallback={null}><SlackAction id={id} /></Suspense>
      <Suspense fallback={null}><ViewerPositions id={id} /></Suspense>
      <div className={`${stack} max-wide:hidden`}><MarketStats market={market} /></div>
    </aside>
    <div className={`${stack} wide:col-1 wide:row-3`}>
      {snapshot.showCosmetics && !market.deletedAt && <MarketActivity market={market} positions={snapshot.stored.positions}
        trades={snapshot.state.trades} now={snapshot.now} displayPlayer={displayPlayer} />}
      <MarketRules market={market} creator={creator} displayPlayer={displayPlayer} />
      <Suspense fallback={null}><OddsHistory id={id} /></Suspense>
      <div className={`${stack} wide:hidden`}><MarketStats market={market} /></div>
    </div>
  </>;
}

const layout = "p-market grid gap-3.5 wrap-anywhere wide:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] wide:items-start wide:gap-x-6";

export default function MarketPage({ params, searchParams }: RouteProps) {
  return <PageMain id="market-shell" className={layout}>
    <RefreshOnShow />
    <Suspense fallback={<>
      <div className={crumbs}>{back}</div><section className={hero}><h1 className={question}>Loading market…</h1></section>
    </>}><MarketContent params={params} searchParams={searchParams} /></Suspense>
  </PageMain>;
}
