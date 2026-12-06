import {
  avatarDetails, eastern, holdingLabel, HOUR, isMarketId, leadingOutcomes, marketSlackLink, marketVolume,
  number, oddsPercent, outcomes, payout, positions, ranked, relativeTime,
} from "@monyo-markets/contract";
import type { LobbyMarket, MarketView, SiteProfile } from "@monyo-markets/contract";
import { cardArtDrawing } from "@monyo-markets/site-server/lobby-card-art";
import Link from "next/link.js";
import { LobbyCountdown } from "./lobby-countdown.tsx";

const outlines = {
  markets: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.8" /></>,
  results: <path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0zM7.5 6H4.5a3 3 0 0 0 3 4.2M16.5 6h3a3 3 0 0 1-3 4.2M12 13.5V17M8.5 20.5h7M9.5 17h5" />,
  leaderboard: <path d="M2.5 20.5h19M4 20.5v-6h5v6M9 20.5V9h6v11.5M15 20.5v-8h5v8" />,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.9-4.3 4.2-6.5 8-6.5s7.1 2.2 8 6.5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  slack: <path d="M9.5 3.5 7.5 20.5M16.5 3.5l-2 17M4 8.5h16.5M3.5 15.5H20" />,
  excluded: <><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>,
};

export function Icon({ name }: { name: keyof typeof outlines }) {
  return <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{outlines[name]}</svg>;
}

export function Coin() {
  return <svg className="i i-coin" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10.5" fill="#ffc83d" stroke="#c98a00" strokeWidth="1.4" />
    <circle cx="12" cy="12" r="7.4" fill="none" stroke="#d89a00" strokeWidth="1.2" />
    <path d="M8.2 15.6V8.6l3.8 4.3 3.8-4.3v7" fill="none" stroke="#6b4600" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function Flame() {
  return <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.6 2.2c.5 3 2.4 4.4 3.9 6.2 1.4 1.6 2.3 3.4 2.3 5.5a6.8 6.8 0 0 1-13.6 0c0-2.9 1.5-4.9 3-6.2.1 1.8.8 3 2.1 3.7-.4-3.6.5-6.7 2.3-9.2z" />
  </svg>;
}

export function avatar(id: string, profiles: ReadonlyMap<string, SiteProfile>, ring = false) {
  const { image, initials, classes } = avatarDetails(id, profiles, ring);
  return image
    ? <img className={classes} src={image} alt="" referrerPolicy="no-referrer" />
    : <span className={classes} aria-hidden="true">{initials}</span>;
}

type Viewer = {
  id: string;
  profiles: ReadonlyMap<string, SiteProfile>;
  holdings: ReadonlyMap<string, ReturnType<typeof positions>[number]>;
  workspaceUrl: string;
  now: number;
};

function creator(market: MarketView, viewer: Viewer) {
  const name = viewer.profiles.get(market.creatorId)?.name ?? market.creatorId;
  const shares = holdingLabel(viewer.holdings.get(market.id));
  return <>{avatar(market.creatorId, viewer.profiles)}<span>{`by ${name}`}</span>
    {market.choices && <span className="chip-kind">Multiple choice</span>}
    {market.creatorId === viewer.id && <span className="chip-mine">Your market</span>}
    {shares && <span className="chip-you"><Coin />{`You hold ${shares}`}</span>}
  </>;
}

function StatusPill({ status }: { status: LobbyMarket["status"] }) {
  if (status === "locked") return <span className="pill pill-locked"><Icon name="lock" />Awaiting result</span>;
  if (status === "soon") return <span className="pill pill-soon"><Flame />Closing soon</span>;
  return <span className="pill pill-live"><span className="dot" />Live</span>;
}

function MarketTitle({ id, question }: Pick<MarketView, "id" | "question">) {
  return isMarketId(id) ? <Link href={`/markets/${id}`}>{question}</Link> : question;
}

function slackButton(entry: LobbyMarket, viewer: Viewer, large = false) {
  const link = marketSlackLink(entry, viewer.id, viewer.workspaceUrl);
  return link && <a className={`btn ${link.canBet ? "btn-slack" : "btn-ghost"}${large ? " btn-xl" : ""}`} href={link.href}>
    <Icon name="slack" />{link.canBet ? "Bet in Slack" : "Open in Slack"}
  </a>;
}

function marketOdds({ market, status }: LobbyMarket, large = false) {
  const odds = market.choices ? ranked(market) : outcomes(market);
  const leaders = market.choices ? leadingOutcomes(market) : [];
  const favorite = leaders.length === 1 ? leaders[0] : undefined;
  const final = status === "locked";
  const shown = large ? odds : odds.slice(0, 3);
  let offset = 0;
  return <>
    {market.choices ? <div className="ch-list">{shown.map(({ label, price, color }) =>
      <div className={`ch-row ${color}`} key={label}>
        <svg className="ch-fill" viewBox="0 0 10000 1" preserveAspectRatio="none" aria-hidden="true"><rect width={price} height="1" /></svg>
        <span className="ch-dot" /><span className="ch-label">{label}</span>
        {label === favorite && <span className="ch-fav">Fav</span>}
        <b className="ch-px">{oddsPercent(price)}<small>%</small></b><span className="ch-mult">{final ? "final" : payout(price)}</span>
      </div>)}
      {odds.length > shown.length && <span className="ch-more">{`+${odds.length - shown.length} more choices`}</span>}
    </div> : odds.map(({ label, price, color }) =>
      <div className={`tile tile-${color}${large ? " tile-lg" : ""}`} key={label}>
        <span className="tile-l"><span className="tile-side">{label}</span>
          <span className="tile-mult">{final ? "final" : `pays ${payout(price)}`}</span></span>
        <span className="tile-px">{oddsPercent(price)}<small>%</small></span>
      </div>)}
    <svg className="bar" viewBox="0 0 10000 7" preserveAspectRatio="none" aria-hidden="true">
      {odds.map(({ label, price, color }) => {
        const start = offset;
        offset += price;
        return <rect key={label} className={`odds-fill ${color}`} x={start} width={price} height="7" />;
      })}
    </svg>
  </>;
}

export function marketCard(entry: LobbyMarket, viewer: Viewer, mostActive: boolean) {
  const { market, status, created } = entry;
  const isNew = viewer.now >= created && viewer.now - created < 48 * HOUR;
  const longshot = status !== "locked" && outcomes(market).some(({ price }) => price <= 1_000);
  const { shares, split } = marketVolume(market);
  const excluded = market.excludedIds.map(id => viewer.profiles.get(id)?.name ?? id);
  return <article className={`mkt is-${status}`} key={market.id}>
    <div className="mkt-status"><StatusPill status={status} />
      <span className={`mkt-when${status === "soon" ? " is-hot" : ""}`}>
        <Icon name={status === "locked" ? "lock" : "clock"} />{relativeTime(entry)}</span>
      <span className="mkt-tags">
        {isNew && <span className="pill pill-new">New</span>}
        {mostActive && <span className="pill tag-most-action">Most action</span>}
        {longshot && <span className="pill tag-longshot">Longshot</span>}
      </span>
    </div>
    <h3 className="mkt-q"><MarketTitle id={market.id} question={market.question} /></h3>
    <div className="mkt-by">{creator(market, viewer)}</div>
    {excluded.length > 0 && <span className="mkt-x"><Icon name="excluded" />{`Can't bet: ${excluded.join(", ")}`}</span>}
    <div className={`mkt-odds${status === "locked" ? " is-final" : ""}`}>{marketOdds(entry)}</div>
    <div className="mkt-foot">
      <span className="mkt-vol"><b>{number.format(shares)}</b> shares in play{split && <span className="mkt-split"><i> · </i>{split}</span>}</span>
      {slackButton(entry, viewer)}
    </div>
  </article>;
}

export function featuredMarket(entry: LobbyMarket, viewer: Viewer) {
  const { market, status, remaining } = entry;
  const { art, drawing } = cardArtDrawing(market);
  const closeAt = new Date(market.closeAt).toISOString();
  return <article className="feature" aria-label="Closing soonest">
    <div className="feature-head">
      <div className="market-sleeve">
        <div>
          <div className="feature-top"><StatusPill status={status} /><span className="feature-kicker">Last call</span></div>
          <h2 className="feature-q"><MarketTitle id={market.id} question={market.question} /></h2>
        </div>
        <svg className="market-art" data-market-art={art} viewBox="0 0 100 100" aria-hidden="true" focusable="false"
          dangerouslySetInnerHTML={{ __html: drawing }} />
      </div>
      <div className="feature-by">{creator(market, viewer)}</div>
      <LobbyCountdown key={closeAt} closeAt={closeAt} remaining={remaining} label={relativeTime(entry)}
        date={`${eastern.format(Date.parse(market.closeAt))} ET`} />
    </div>
    <div className="feature-grid"><div className="feature-odds">{marketOdds(entry, true)}</div>{slackButton(entry, viewer, true)}</div>
  </article>;
}
