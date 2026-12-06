import {
  activeTheme, eastern, findMarket, getEntry, leadingOutcomes, lobbyMarkets, marketPageEntry, marketSlackLink,
  number, oddsPercent, outcomes, payout, positions, ranked, relativeTime, remainingParts,
} from "@monyo-markets/contract";
import type { LobbyMarket } from "@monyo-markets/contract";
import { cardArtDrawing } from "@monyo-markets/site-server/lobby-card-art";
import { headers } from "next/headers";
import Link from "next/link";
import { cache, Fragment, Suspense } from "react";
import { protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { readState } from "../../../snapshots.ts";
import { avatar, Coin, Icon } from "../../lobby-cards.tsx";
import { MarketRules, MarketStats, PositionCard } from "./market-cards.tsx";
import { Flame, MarketShell } from "./market-shell.tsx";
import { OddsChart } from "./odds-chart.tsx";

type RouteProps = { params: Promise<{ id: string }> };
type MarketProps = { id: string };

const readMarketRender = cache(async (id: string) => {
  const config = readSiteConfig();
  const access = protectedSession(await headers(), config);
  if (access.refusal) return undefined;
  const state = await readState();
  const stored = findMarket(state, id);
  if (!stored) return undefined;
  const now = Date.now();
  return { access, state, stored, now, entry: marketPageEntry(stored, now), workspaceUrl: config.slackWorkspaceUrl };
});

export async function generateMetadata({ params }: RouteProps) {
  const snapshot = await readMarketRender((await params).id);
  return snapshot ? { title: `${snapshot.entry.market.question} · Monyo Markets` } : {};
}

function Countdown({ entry }: { entry: LobbyMarket }) {
  const { market, status, remaining } = entry;
  const close = Date.parse(market.closeAt);
  if (status === "locked") {
    const label = market.status === "resolved" ? "Resolved" : market.status === "voided" ? "Voided"
      : Number.isFinite(remaining) ? relativeTime(entry) : "Closed";
    return <span className="mk-closed"><Icon name="lock" />{label}</span>;
  }
  if (!Number.isFinite(close)) return null;
  const { days, hours, minutes } = remainingParts(remaining);
  const cells = [[days, "days"], [hours, "hrs"], [minutes, "min"]] as const;
  return <div className={`clock ${status === "live" ? "clock-calm" : ""}`} data-close-at={new Date(close).toISOString()}>
    <span className="clock-lead">Closes in</span>
    {cells.map(([value, label], index) => <Fragment key={label}>
      {index > 0 && <i aria-hidden="true">:</i>}
      <span className="clock-cell"><b>{String(value).padStart(2, "0")}</b><small>{label}</small></span>
    </Fragment>)}
    <span className="clock-when">{eastern.format(close)} ET</span>
  </div>;
}

function MarketStatus({ market, status }: LobbyMarket) {
  if (market.settlement?.status === "resolved") return <span className="pill pill-locked">{market.settlement.winner} won</span>;
  if (market.settlement?.status === "voided") return <span className="pill pill-locked">Voided</span>;
  if (status === "locked") return <span className="pill pill-locked"><Icon name="lock" />Awaiting result</span>;
  if (status === "soon") return <span className="pill pill-soon"><Flame />Closing soon</span>;
  return <span className="pill pill-live"><span className="dot" />Live</span>;
}

async function MarketOdds({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  if (!snapshot) return null;
  const { market, status } = snapshot.entry;
  if (market.status === "voided") return <div className="mk-void"><strong>Voided</strong><p>All trades reversed</p></div>;
  const odds = market.choices ? ranked(market) : outcomes(market);
  const leaders = market.choices ? leadingOutcomes(market) : [];
  const final = status === "locked";
  let offset = 0;
  return <div className={`bigodds${final ? " is-final" : ""}`}>
    {market.choices ? <div className="ch-list">{odds.map(({ label, price, color }) => <div className={`ch-row ${color}`} key={label}>
      <svg className="ch-fill" viewBox="0 0 10000 1" preserveAspectRatio="none" aria-hidden="true"><rect width={price} height="1" /></svg>
      <span className="ch-dot" /><span className="ch-label">{label}</span>
      {leaders.length === 1 && label === leaders[0] && <span className="ch-fav">Fav</span>}
      <b className="ch-px">{oddsPercent(price)}<small>%</small></b><span className="ch-mult">{final ? "final" : payout(price)}</span>
    </div>)}</div> : odds.map(({ label, price, color }) => <div className={`tile tile-${color} tile-lg`} key={label}>
      <span className="tile-l"><span className="tile-side">{label}</span>
        <span className="tile-mult">{final ? "final" : `pays ${payout(price)}`}</span></span>
      <span className="tile-px">{oddsPercent(price)}<small>%</small></span>
    </div>)}
    <svg className="bar" viewBox="0 0 10000 7" preserveAspectRatio="none" aria-hidden="true">
      {odds.map(({ price, color }) => {
        const start = offset;
        offset += price;
        return <rect key={color} className={`odds-fill ${color}`} x={start} width={price} height="7" />;
      })}
    </svg>
    {!market.choices && <p className="crowd">Crowd says <b>{oddsPercent(market.priceBasisPoints.YES)}% YES</b></p>}
  </div>;
}

async function SlackAction({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  if (!snapshot) return null;
  const link = marketSlackLink(snapshot.entry, snapshot.access.userId, snapshot.workspaceUrl);
  return link && <div className="mk-action">
    <a className={`btn ${link.canBet ? "btn-slack" : "btn-ghost"} btn-xl`} href={link.href}>
      <Icon name="slack" />{link.canBet ? "Bet in Slack" : "Open in Slack"}
    </a><p>Opens the market post in Slack</p>
  </div>;
}

async function ViewerPositions({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  if (!snapshot) return null;
  const { state, access, now, stored, entry } = snapshot;
  const holding = positions({ ...state, markets: { [id]: stored } }, access.userId, now)[0];
  return <PositionCard market={entry.market} holding={holding} />;
}

async function OddsHistory({ id }: MarketProps) {
  const snapshot = await readMarketRender(id);
  return snapshot && <OddsChart market={snapshot.entry.market} trades={snapshot.state.trades} />;
}

const back = <Link className="mk-back" href="/">‹ Markets</Link>;

async function MarketContent({ params }: RouteProps) {
  const { id } = await params;
  const snapshot = await readMarketRender(id);
  if (!snapshot) return <main><h1>Market not found</h1><Link href="/">Markets</Link></main>;
  const { state, now, entry, access } = snapshot;
  const { market } = entry;
  const { userId, directory: { profiles } } = access;
  const name = profiles.get(market.creatorId)?.name ?? market.creatorId;
  const { art, drawing } = cardArtDrawing(market);
  const balance = <a className="wallet" href="/me"><Coin />
    <span className="wallet-n">{number.format(getEntry(state.players, userId)?.balance ?? 1000)}</span>
    <span className="wallet-u">credits</span>{avatar(userId, profiles, true)}</a>;
  return <MarketShell theme={activeTheme(now, state.themeOverride)} entries={lobbyMarkets(state, now)} balance={balance}>
    <div className="crumbs">{back}<MarketStatus {...entry} /></div>
    <section className="mk-hero">
      <div className="market-sleeve"><h1 className="mk-q">{market.question}</h1>
        <svg className="market-art" data-market-art={art} viewBox="0 0 100 100" aria-hidden="true" focusable="false"
          dangerouslySetInnerHTML={{ __html: drawing }} />
      </div>
      <div className="mk-meta">
        <div className="mk-creator">{avatar(market.creatorId, profiles)}
          <span><small>Created by</small><b>{name}</b></span>
        </div>
        <Countdown entry={entry} />
      </div>
      <Suspense fallback={null}><MarketOdds id={id} /></Suspense>
    </section>
    <aside className="mk-rail">
      <Suspense fallback={null}><SlackAction id={id} /></Suspense>
      <Suspense fallback={null}><ViewerPositions id={id} /></Suspense>
      <div className="mk-desktop-stats"><MarketStats market={market} /></div>
    </aside>
    <div className="mk-story">
      <MarketRules market={market} name={name} profiles={profiles} />
      <Suspense fallback={null}><OddsHistory id={id} /></Suspense>
      <div className="mk-mobile-stats"><MarketStats market={market} /></div>
    </div>
  </MarketShell>;
}

export default function MarketPage({ params }: RouteProps) {
  return <Suspense fallback={<MarketShell>
    <div className="crumbs">{back}</div><section className="mk-hero"><h1 className="mk-q">Loading market…</h1></section>
  </MarketShell>}><MarketContent params={params} /></Suspense>;
}
