import { isMarketId, relativeTime } from "@monyo-markets/contract";
import type { MarketView } from "@monyo-markets/contract";
import {
  bustMeterValues, credits, easternDate, holdings, netClass, openPositionRows, playerCardValues, results, signedCredits,
} from "@monyo-markets/contract/profile-view";
import type { OpenMarket, Profiles, Settled } from "@monyo-markets/contract/profile-view";
import { Fragment } from "react";
import { avatar, Coin, Flame, Icon } from "../lobby-cards.tsx";

function FormGuide({ history }: { history: Settled[] }) {
  const recent = history.slice(0, 4);
  if (!recent.length) return <p className="form pf-muted">No settled positions</p>;
  const count = (result: keyof typeof results) => recent.filter(item => item.result === result).length;
  const even = count("even");
  return <div className="form">
    <span className="form-l">{`Last ${recent.length}`}</span>
    <span className="form-dots">{recent.map(({ result }, index) =>
      <span key={index} className={`fm-${result}`} aria-label={results[result].title} title={results[result].title}>{results[result].form}</span>)}</span>
    <span className="form-rec">{`${count("won")}W · ${count("lost")}L · ${count("void")} void${even ? ` · ${even} even` : ""}`}</span>
  </div>;
}

function BustMeter({ balance }: { balance: number }) {
  const { bustLine, max, fill, mark, gap } = bustMeterValues(balance);
  return <div className="bust">
    <div className="bust-top"><span><svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M12 2.5c-4.7 0-8 3.2-8 7.7 0 2.5 1.1 4.3 2.8 5.3v2.6c0 .8.7 1.5 1.5 1.5h.9v1.4h1.6v-1.4h2.4v1.4h1.6v-1.4h.9c.8 0 1.5-.7 1.5-1.5v-2.6c1.7-1 2.8-2.8 2.8-5.3 0-4.5-3.3-7.7-8-7.7zM6.9 11.2a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zm6 0a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zM12 13.8l-1.2 2.1h2.4z" />
    </svg>{`Bust line ${bustLine}`}</span>
      <b className={netClass(gap)}>{gap < 0 ? `${credits.format(-gap)} below` : `${credits.format(gap)} clear`}</b></div>
    <svg className="bust-bar" viewBox="0 0 1000 18" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="bust-fill" gradientUnits="userSpaceOnUse" x2="500">
        <stop offset="0" className="bust-low" /><stop offset=".36" className="bust-mid" /><stop offset="1" className="bust-high" />
      </linearGradient></defs>
      <rect className="bust-track" y="4" width="1000" height="10" rx="12" />
      <rect className="bust-fill" y="4" width={fill} height="10" rx="12" />
      <line className="bust-mark" x1={mark} x2={mark} y1="0" y2="18" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="bust-scale"><span>0</span><span>{credits.format(max)}</span></div>
  </div>;
}

export function PlayerCard({ card, subject, profiles, history, settled, equity }: {
  card: ReturnType<typeof playerCardValues>; subject: string; profiles: Profiles;
  history: Settled[]; settled: bigint; equity: number | undefined;
}) {
  const { own, balance, name, rankIndex, row, gap, rank, bankruptcies } = card;
  return <section className="pcard">
    <div className="pcard-id"><span className="pcard-av">{avatar(subject, profiles, own)}
      {row && <b className="rank-badge">{`#${rankIndex + 1}`}</b>}</span>
      <div>{own && <span className="pill pf-you">You</span>}
        <h1 className="pcard-name">{name}</h1><p className="pcard-rank">{gap ? `${rank} · ${gap}` : rank}</p></div>
    </div>
    <dl className={own ? "pf-stats" : "pf-stats pf-stats-public"}>
      {own && <div className="pf-stat pf-stat-gold"><dt>Stored balance</dt><dd><Coin />{credits.format(balance)}</dd></div>}
      <div className="pf-stat"><dt>Equity</dt><dd>{equity === undefined ? "Unavailable" : credits.format(equity)}</dd></div>
      <div className="pf-stat"><dt>Settled net</dt><dd className={netClass(settled)}>{signedCredits.format(settled)}</dd></div>
      <div className="pf-stat"><dt>Bankruptcies</dt><dd>{credits.format(bankruptcies)}
        {bankruptcies === 0 && <span className="pf-clean">Clean record</span>}</dd></div>
    </dl>
    {own && <p className="pf-muted">Weekly credits apply at your next Slack action.</p>}
    <FormGuide history={history} />
    {own && <BustMeter balance={balance} />}
  </section>;
}

function MarketTitle({ market: { id, question } }: { market: MarketView }) {
  return isMarketId(id) ? <a href={`/markets/${id}`}>{question}</a> : question;
}

function StatusPill({ status }: { status: OpenMarket["status"] }) {
  if (status === "locked") return <span className="pill pill-locked"><Icon name="lock" />Awaiting result</span>;
  if (status === "soon") return <span className="pill pill-soon"><Flame />Closing soon</span>;
  return <span className="pill pill-live"><span className="dot" />Live</span>;
}

export function OpenPositions({ rows }: { rows: ReturnType<typeof openPositionRows> }) {
  return <section aria-labelledby="profile-open">
    <div className="pf-heading"><h2 id="profile-open">Open positions <span className="pf-count">{rows.length}</span></h2></div>
    {rows.length ? <div className="plist">{rows.map(({ entry, position, shares }, index) =>
      <article className={`prow is-${entry.status}`} key={index}>
        <div className="prow-top"><StatusPill status={entry.status} /><span className="prow-when">{relativeTime(entry)}</span></div>
        <h3 className="prow-q"><MarketTitle market={entry.market} /></h3>
        {shares.map(({ label, count, color }) => {
          const net = BigInt(count) + BigInt(position.netCredits);
          return <dl className="prow-stats" key={label}>
            <div className="prow-cell"><dt>Holding</dt><dd><span className={color}>{`${credits.format(count)} ${label}`}</span></dd></div>
            <div className="prow-cell"><dt>{position.netCredits > 0 ? "Received" : "Paid"}</dt>
              <dd>{credits.format(Math.abs(position.netCredits))}</dd></div>
            <div className="prow-cell"><dt>{`If ${label} wins`}</dt><dd className="pf-gold">{credits.format(count)}</dd></div>
            <div className="prow-cell"><dt>Net if won</dt><dd className={netClass(net)}>{signedCredits.format(net)}</dd></div>
          </dl>;
        })}
      </article>)}</div> : <p className="pf-muted">No open positions</p>}
  </section>;
}

export function History({ history, settled }: { history: Settled[]; settled: bigint }) {
  return <section aria-labelledby="profile-history">
    <div className="pf-heading"><h2 id="profile-history">History <span className="pf-count">{history.length}</span></h2>
      <span className={`pf-total ${netClass(settled)}`}>{`${signedCredits.format(settled)} settled`}</span></div>
    {history.length ? <div className="hlist">{history.map(({ market, position, result, date }, index) => {
      const shares = holdings(position);
      const outcome = market.settlement?.status === "resolved" ? `${market.settlement.winner} won` : "Trades reversed";
      return <article className={`hrow is-${result}`} key={index}>
        <span className="hrow-badge">{results[result].label}</span>
        <div className="hrow-mid"><h3 className="hrow-q"><MarketTitle market={market} /></h3>
          <div className="hrow-meta">{shares.map(({ label, count, color }, shareIndex) => <Fragment key={label}>
            {shareIndex > 0 && " + "}<span className={color}>{`${credits.format(count)} ${label}`}</span>
          </Fragment>)}{`${shares.length ? " · " : ""}${outcome}${Number.isFinite(date) ? ` · ${easternDate.format(date)}` : ""}`}</div></div>
        <b className={`hrow-net ${netClass(position.netCredits)}`}>{signedCredits.format(position.netCredits)}</b>
      </article>;
    })}</div> : <p className="pf-muted">No settled markets</p>}
  </section>;
}
