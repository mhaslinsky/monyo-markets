import { randomUUID } from "node:crypto";
import { AUDIT_REASON_LIMIT, creatorFallbackReason, creditSupply, economyReportKinds, economyWeekMs, economyWeeks, economyWeekStart, getEntry, isAdminId, isKnownAuditEntry, isUnsettled, marketLinks, marketResolutionRefusal, number, openPositionCostMicros, parlayState, roundCostCredits, status } from "@monyo-markets/contract";
import type { AuditChange, Market, ResolvePlayer, State } from "@monyo-markets/contract";
import { hasAdminAccess, hasStaffAccess, MANAGE_COOKIE, marketControls, marketPath, recentAdminAudit } from "@monyo-markets/site-server";
import { notFound } from "next/navigation";
import { Fragment, Suspense } from "react";
import { marketManagement } from "../../../manage.ts";
import { readSitePage } from "../../../site-page-request.ts";
import { ShellData } from "../../site-frame.tsx";
import { Player } from "../player.tsx";
import { PageMain } from "../page-main.tsx";
import { ParlayPreview } from "../parlay-preview.tsx";
import { AdminEvents } from "./events.tsx";

export async function generateMetadata() {
  const { display } = await readSitePage();
  return "consoleLabel" in display && display.consoleLabel
    ? { title: `${display.consoleLabel} console · Monyo Markets` }
    : {};
}

const card = "min-w-0 rounded-xl border border-line bg-surface p-4";
const heading = "m-0 text-lg font-extrabold";
const action = "inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent p-0 font-[inherit] text-sm font-bold text-text underline underline-offset-4";
const field = "w-full min-w-0 box-border rounded-lg border border-line bg-surface p-2 font-[inherit] text-text";
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

function time(value: string) {
  return `${eastern.format(new Date(value))} ET`;
}

type Controls = { csrf: string; userId: string; state: State; now: number; isAdmin: boolean };

function ManageFields({ csrf, kind }: { csrf: string; kind: string }) {
  return <>
    <input type="hidden" name="csrf" value={csrf} />
    <input type="hidden" name="request" value={marketManagement().requestId()} />
    <input type="hidden" name="kind" value={kind} />
  </>;
}

function Reason() {
  return <label className="grid gap-1 font-bold">Reason
    <textarea name="reason" className={field} maxLength={AUDIT_REASON_LIMIT} rows={2} required />
  </label>;
}

function MarketActions({ market, controls, queue, voidedDependents }: {
  market: Market; controls: Controls; queue?: boolean; voidedDependents?: Market[];
}) {
  const allowed = marketControls(controls.state, market, controls.userId, controls.now);
  const path = `${marketPath(market.id)}/manage`;
  const manage = `${marketPath(market.id)}?manage=1#manage-market`;
  return <div className="flex flex-wrap items-start gap-x-4">
    {!queue && controls.isAdmin && isUnsettled(market) && <a className={action} href={`?tab=markets&edit=${market.id}#market-editor`}>Edit</a>}
    {!queue && !controls.isAdmin && allowed.close && <a className={action} href={manage}>Close betting</a>}
    {allowed.resolve && <a className={action} href={manage}>Resolve</a>}
    {!queue && allowed.void && <a className={action} href={manage}>Void</a>}
    {!queue && allowed.reopen && market.settlement?.status === "resolved" && <details>
      <summary className={action}>Reopen</summary>
      <form method="post" action={path} className="grid gap-2">
        <ManageFields csrf={controls.csrf} kind="reopenMarket" />
        <input type="hidden" name="expectedSettlement" value={JSON.stringify(market.settlement)} />
        <p className="m-0 text-text-2">Reopening reverses payouts. Betting stays closed.</p>
        <ParlayPreview markets={controls.state.markets} marketId={market.id} settlement={null} />
        {Boolean(voidedDependents?.length) && <div className="text-sm wrap-anywhere">
          <p className="m-0 font-bold">These markets stay voided</p>
          <ul className="m-0 mt-1 list-disc pl-4">{voidedDependents?.map(dependent => <li key={dependent.id}>
            <a className="underline" href={marketPath(dependent.id)}>{dependent.question}</a>
          </li>)}</ul>
        </div>}
        <Reason />
        <button className={action}>Reopen market</button>
      </form>
    </details>}
  </div>;
}

function MarketEditor({ market, csrf, players, displayPlayer, editCloseTime }: { market: Market; csrf: string; players: string[]; displayPlayer: ResolvePlayer; editCloseTime: boolean }) {
  const people = [...new Set([...players, ...market.excludedIds])].sort((left, right) => displayPlayer(left).name.localeCompare(displayPlayer(right).name));
  return <section id="market-editor" className={`${card} grid scroll-mt-28 gap-3`}>
    <h2 className={heading}>Edit market</h2>
    <form method="post" action={`${marketPath(market.id)}/manage`} className="grid gap-3">
      <ManageFields csrf={csrf} kind="editMarket" />
      <input type="hidden" name="originalExcludedIds" value={JSON.stringify(market.excludedIds)} />
      <label className="grid gap-1 font-bold">Question
        <input className={field} name="question" defaultValue={market.question} required />
      </label>
      <label className="grid gap-1 font-bold">Resolution criteria
        <textarea className={field} name="criteria" defaultValue={market.criteria} rows={3} required readOnly={Boolean(market.legs)} />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 font-bold">New close time (ET)
          <input className={field} type="datetime-local" name="close" disabled={!editCloseTime} />
          <span className="text-sm font-normal text-text-2">Current {time(market.closeAt)}</span>
        </label>
        <label className="grid gap-1 font-bold">New decision time (ET)
          <input className={field} type="datetime-local" name="decide" />
          <span className="text-sm font-normal text-text-2">{market.decideAt ? `Current ${time(market.decideAt)}` : "No decision time"}</span>
        </label>
      </div>
      <fieldset className="m-0 min-w-0 rounded-lg border border-line p-3">
        <legend className="font-bold">Who can’t bet</legend>
        <div className="grid max-h-44 gap-1 overflow-y-auto sm:grid-cols-2">
          {people.map(id => <label key={id} className="flex items-center gap-2">
            <input type="checkbox" name={`exclude-${id}`} defaultChecked={market.excludedIds.includes(id)} /><Player player={displayPlayer(id)} nameOnly noLink />
          </label>)}
        </div>
      </fieldset>
      <Reason />
      <div className="flex gap-4"><button className={action}>Save edit</button><a className={action} href="/admin?tab=markets#markets">Cancel</a></div>
    </form>
  </section>;
}

function auditValue(fieldName: string, value: AuditChange["before"], displayPlayer: ResolvePlayer, state: State) {
  if (value === null) return "None";
  if (fieldName === "excludedIds" && Array.isArray(value)) return value.length
    ? value.map((id, index) => <Fragment key={id}>{index > 0 && ", "}<Player player={displayPlayer(String(id))} nameOnly /></Fragment>)
    : "None";
  if (["closeAt", "decideAt", "settledAt", "startAt", "endAt", "noteAt", "startsAt", "endsAt", "eventAt"].includes(fieldName) && typeof value === "string" && Number.isFinite(Date.parse(value))) return time(value);
  if (["startsAt", "endsAt"].includes(fieldName) && typeof value === "number" && Number.isFinite(new Date(value).getTime())) return time(new Date(value).toISOString());
  if (fieldName === "eventId" && typeof value === "string") return getEntry(state.events ?? {}, value)?.name ?? value;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

const labels: Record<string, string> = {
  clearCreatorBetLock: "Cleared creator pledge", creatorWontBet: "Creator pledge",
  editMarket: "Edited market", reopenMarket: "Reopened market", deleteMarket: "Deleted market", adjustBalance: "Adjusted balance",
  setMarketNote: "Updated status note", note: "Status note", noteAt: "Note time",
  createEvent: "Created event or league", updateEvent: "Edited event or league", setMarketEvent: "Moved market",
  startsAt: "Start time", endsAt: "End time", eventId: "Event or league", kind: "Kind", name: "Name", description: "Description",
  scoreDays: "Days to settle",
  setAdmin: "Changed admin role", setModerator: "Changed moderator role", close: "Closed market",
  setFeatureFlag: "Changed feature flag", cosmetics: "Cosmetics",
  undoBankruptcy: "Undid bankruptcy", resetPlayer: "Reset player", resolve: "Resolved market", void: "Voided market",
  undoTrades: "Undid trades", settleNow: "Settled as of event time", exclude: "Changed exclusions", closeAt: "Close time", decideAt: "Decision time", excludedIds: "Who can’t bet",
};

function Economy({ state, now, displayPlayer, csrf, isAdmin }: {
  state: State; now: number; displayPlayer: ResolvePlayer; csrf?: string; isAdmin: boolean;
}) {
  const firstChange = Math.min(...(state.economy ?? []).map(({ at }) => Date.parse(at)));
  const weeks = economyWeeks(state, economyWeekStart(now), 8).filter((week, index) =>
    index === 0 || week.settledParlays > 0 || week.start + economyWeekMs > firstChange);
  const flags = state.flags?.filter(flag => !getEntry(state.markets, flag.marketId)?.deletedAt)
    .slice(-10).reverse() ?? [];
  let positionValue = 0n;
  for (const market of Object.values(state.markets).filter(isUnsettled)) {
    for (const position of Object.values(market.positions)) {
      positionValue += openPositionCostMicros(market, position);
    }
  }
  const cells = (created: bigint, destroyed: bigint) => <>
    <td className="px-2 text-right">{number.format(created)}</td>
    <td className="px-2 text-right">{number.format(destroyed)}</td>
    <td className="px-2 text-right">{number.format(created + destroyed)}</td>
  </>;
  return <section id="economy" className={`${card} mb-4 grid scroll-mt-28 gap-3`}>
    <h2 className={heading}>Economy</h2>
    {csrf && isAdmin && <form method="post" action="/admin/flags/submit" className="grid max-w-sm gap-2">
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="requestId" value={randomUUID()} />
      <input type="hidden" name="flag" value="cosmetics" />
      <label className="grid gap-1 font-bold">Cosmetics
        <select name="value" className={field} defaultValue={state.featureFlags?.cosmetics ?? "off"}>
          <option value="off">Off</option>
          <option value="staff">Staff</option>
          <option value="everyone">Everyone</option>
        </select>
      </label>
      <Reason />
      <button className={action}>Save cosmetics</button>
    </form>}
    <dl className="m-0 flex flex-wrap gap-x-8 gap-y-2">
      <div><dt>Credits in balances</dt><dd className="m-0 font-bold">{number.format(creditSupply(state))}</dd></div>
      <div><dt>Open bets at cost</dt><dd className="m-0 font-bold">{number.format(roundCostCredits(positionValue))}</dd></div>
    </dl>
    <div className="overflow-x-auto">
      <h3 className="mb-2 mt-0 text-base font-bold">Possible teaming</h3>
      {flags.length ? <table className="w-full border-collapse text-sm tabular-nums">
        <thead><tr>{["Time (ET)", "Market", "Seller", "Other players", "Lost credits", "Action"].map(label =>
          <th key={label} scope="col" className="px-2 py-1 text-left">{label}</th>)}</tr></thead>
        <tbody>{flags.map(flag => {
          const market = getEntry(state.markets, flag.marketId);
          return <tr key={flag.id} className="border-t border-line">
            <td className="whitespace-nowrap px-2 py-1"><time dateTime={flag.at}>{time(flag.at)}</time></td>
            <td className="px-2">{market ? <a href={marketPath(flag.marketId)}>{market.question}</a> : flag.marketId}</td>
            <td className="px-2"><Player player={displayPlayer(flag.sellerId)} nameOnly /></td>
            <td className="px-2">{flag.counterparties.length ? flag.counterparties.map(({ userId }, index) =>
              <Fragment key={userId}>{index > 0 && ", "}<Player player={displayPlayer(userId)} nameOnly /></Fragment>) : "None identified"}</td>
            <td className="px-2">{number.format(flag.loss)}</td>
            <td className="px-2">{flag.undoId ? "Trades undone" : csrf && market && isUnsettled(market) && <form method="post" action={`${marketPath(market.id)}/manage`}>
              <input type="hidden" name="csrf" value={csrf} />
              <input type="hidden" name="kind" value="undoTrades" />
              <input type="hidden" name="request" value={marketManagement().requestId()} />
              <input type="hidden" name="flag" value={flag.id} />
              <button className={action}>Undo trades in this window</button>
            </form>}</td>
          </tr>;
        })}</tbody>
      </table> : <p className="m-0 text-sm text-text-2">No flags yet.</p>}
    </div>
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm tabular-nums">
        <caption className="mb-2 text-left text-text-2">Recorded changes by week, last 8 at most (UTC)</caption>
        <thead><tr>
          <th scope="col" className="px-2 text-left">Week starting</th>
          <th scope="col" className="px-2 text-left">Source</th>
          {["Created", "Destroyed", "Net"].map(label => <th key={label} scope="col" className="px-2 text-right">{label}</th>)}
        </tr></thead>
        <tbody>{weeks.map(({ start, created, destroyed, byKind, parlayMinting, settledParlays }) => {
          const date = new Date(start).toISOString().slice(0, 10);
          return <Fragment key={date}>
            <tr className="border-t border-line font-bold">
              <th scope="row" className="whitespace-nowrap px-2 py-1 text-left"><time dateTime={date}>{date}</time></th>
              <td className="px-2">Total</td>{cells(created, destroyed)}
            </tr>
            {economyReportKinds.map(kind => {
              const totals = byKind.get(kind);
              return totals && <tr key={kind}><td /><th scope="row" className="px-2 text-left font-normal">{kind}</th>
                {cells(totals.created, totals.destroyed)}</tr>;
            })}
            <tr>
              <td />
              <th scope="row" className="px-2 text-left font-normal">{`Parlay minting · ${number.format(settledParlays)} settled`}</th>
              <td /><td />
              <td className="px-2 text-right">{number.format(parlayMinting)}</td>
            </tr>
          </Fragment>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

const consoleTabs = [
  ["markets", "Markets"], ["events", "Events"], ["players", "Players"], ["audit", "Audit log"], ["economy", "Economy"],
] as const;
type ConsoleParams = Promise<{ tab?: string; q?: string; edit?: string; new?: string }>;

async function Console({ searchParams }: { searchParams: ConsoleParams }) {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { access, config, display, displayPlayer, state, now } = request;
  if (!access || !state || !hasStaffAccess(state, access.userId)) notFound();
  const isAdmin = hasAdminAccess(state, access.userId);
  const { tab, q: playerSearch, edit, new: createEvent } = await searchParams;
  const tabs = consoleTabs.filter(([id]) => id !== "players" || isAdmin);
  const requested = tab ?? (isAdmin && playerSearch !== undefined ? "players" : "markets");
  const selected = tabs.find(([id]) => id === requested)?.[0] ?? "markets";
  const query = typeof playerSearch === "string" ? playerSearch.trim().slice(0, 120) : "";
  const editing = selected === "markets" && isAdmin && typeof edit === "string" ? getEntry(state.markets, edit) : undefined;
  const players = selected === "players" || editing
    ? [...new Set([...access.directory.members, ...Object.keys(state.players)])].filter(isAdminId)
      .sort((left, right) => displayPlayer(left).name.localeCompare(displayPlayer(right).name))
    : [];
  const matches = players.filter(id => `${displayPlayer(id).name} ${id}`.toLowerCase().includes(query.toLowerCase()));
  const markets = Object.values(state.markets).filter(market => !market.deletedAt)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const automaticDependents = selected === "markets" && isAdmin ? Map.groupBy(markets.flatMap(market => {
    const links = marketLinks(market);
    const settlement = market.settlement;
    if (!settlement || !links.length) return [];
    const automatic = (settlement.status === "voided" && settlement.voidCause === "condition") || (market.legs && (
      settlement.status === "resolved" || parlayState(market.legs, state.markets) === "voided" ||
      state.auditLog?.some(entry => entry.subject === market.id && entry.action === "void" &&
        links.some(link => entry.reason === `Parlay leg updated (${link.marketId})`))
    ));
    return automatic ? links.map(link => ({ market, legId: link.marketId })) : [];
  }), entry => entry.legId) : undefined;
  const closed = markets.filter(market => !marketResolutionRefusal(market, status(market, now), state.markets));
  const management = config.action && marketManagement();
  const controls = management && { csrf: management.csrf(access.session), userId: access.userId, state, now, isAdmin };
  const notice = management && management.adminNotice(access.session, access.cookies.get(MANAGE_COOKIE));
  const audit = selected === "audit" ? recentAdminAudit(state, isAdmin) : [];

  return <>
    <ShellData display={display} />
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h1 className="h1 m-0">{isAdmin ? "Admin console" : "Moderator console"}</h1>
      {selected === "events" && closed.length > 0 && <a className="flex min-h-11 items-center text-sm text-text-2"
        href="/admin?tab=markets#needs-attention">{closed.length} awaiting result</a>}
    </div>
    {notice && <p role="status" className={`${card} m-0 mb-4`}>{notice}</p>}
    {selected !== "events" && <section id="needs-attention" className={`${card} mb-4 border-gold-line`}>
      <h2 className={heading}>Needs attention</h2>
      {!closed.length && <p className="m-0 mt-2 text-text-2">No markets awaiting a result.</p>}
      {closed.map(market => <article key={market.id} className="mt-3 border-t border-line pt-3">
        <a className="font-bold text-text" href={marketPath(market.id)}>{market.question}</a>
        <p className="m-0 text-sm text-text-2"><Player player={displayPlayer(market.creatorId)} nameOnly /> · Close time {time(market.closeAt)}</p>
        {controls && <MarketActions market={market} controls={controls} queue />}
      </article>)}
    </section>}
    <nav className="mb-4 flex flex-wrap gap-2" aria-label={isAdmin ? "Admin sections" : "Moderator sections"}>
      {tabs.map(([id, label]) => <a key={id} href={`/admin?tab=${id}`}
        className={`chip max-wide:min-h-11! max-wide:min-w-11! no-underline ${selected === "events" ? "max-wide:px-2! max-wide:text-xs!" : ""} aria-[current=page]:border-text! aria-[current=page]:bg-text! aria-[current=page]:text-bg!`}
        aria-current={selected === id ? "page" : undefined}>{label}</a>)}
    </nav>
    {selected === "events" && <AdminEvents events={state.events ?? {}} markets={markets} now={now}
      csrf={controls ? controls.csrf : undefined} requestId={management ? management.requestId() : undefined}
      edit={typeof edit === "string" ? edit : undefined} create={createEvent} />}
    {selected === "economy" && <Economy state={state} now={now} displayPlayer={displayPlayer} csrf={controls ? controls.csrf : undefined} isAdmin={isAdmin} />}
    {selected === "audit" && <section id="audit" className={`${card} scroll-mt-28`}>
        <h2 className={heading}>Latest changes</h2>
        {!audit.length && <p className="m-0 mt-2 text-text-2">No audit entries yet.</p>}
        {audit.map((entry, index) => <article key={index} className="mt-3 grid gap-1 break-words border-t border-line pt-3">
          <div className="flex flex-wrap justify-between gap-x-2">
            <strong>{getEntry(labels, entry.action) ?? entry.action}</strong>
            <time className="text-sm text-text-2" dateTime={entry.at}>{time(entry.at)}</time>
          </div>
          <p className="m-0 text-text-2">{entry.action === "createEvent" || entry.action === "updateEvent"
            ? getEntry(state.events ?? {}, entry.subject)?.name ?? entry.subject
            : getEntry(state.markets, entry.subject)?.question ?? (isAdminId(entry.subject) ? <Player player={displayPlayer(entry.subject)} nameOnly /> : entry.subject)}</p>
          {isKnownAuditEntry(entry) && entry.changes.map((change, changeIndex) => <p key={changeIndex} className="m-0 text-sm">
            {change.field.map(part => getEntry(labels, part) ?? part).join(" / ")}:{" "}
            {auditValue(change.field.at(-1) ?? "", change.before, displayPlayer, state)} → {auditValue(change.field.at(-1) ?? "", change.after, displayPlayer, state)}
          </p>)}
          {isKnownAuditEntry(entry) && entry.creatorConflictFallback && <p className="m-0">{creatorFallbackReason}</p>}
          {entry.reason && (!isKnownAuditEntry(entry) || !entry.creatorConflictFallback || entry.reason !== creatorFallbackReason) && <p className="m-0">{entry.reason}</p>}
          <p className="m-0 text-sm text-text-2"><Player player={displayPlayer(entry.adminId)} nameOnly /></p>
        </article>)}
      </section>}
    {selected === "markets" && <div className="grid min-w-0 gap-4">
        {editing && controls && isUnsettled(editing) && <MarketEditor market={editing} csrf={controls.csrf} players={players} displayPlayer={displayPlayer}
          editCloseTime={marketControls(state, editing, controls.userId, now).editCloseTime} />}
        <section id="markets" className={`${card} scroll-mt-28`}>
          <h2 className={heading}>All markets</h2>
          {!markets.length && <p className="m-0 mt-2 text-text-2">No markets yet.</p>}
          {markets.map(market => {
            const dependents = automaticDependents?.get(market.id)?.map(entry => entry.market) ?? [];
            return <article key={market.id} className="mt-3 grid gap-x-3 border-t border-line pt-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0 break-words">
                <a className="font-bold text-text" href={marketPath(market.id)}>{market.question}</a>
                <p className="m-0 text-sm text-text-2"><Player player={displayPlayer(market.creatorId)} nameOnly /> · <span className="capitalize">{status(market, now)}</span></p>
                {dependents.length > 0 && <ul className="m-0 mt-1 list-disc pl-4 text-sm">
                  {dependents.map(dependent => <li key={dependent.id}>
                    <a className="underline" href={marketPath(dependent.id)}>{dependent.question}</a>
                    {" · "}{dependent.settlement?.status === "resolved" ? `Paid ${dependent.settlement.winner}` : "Auto-voided"}
                  </li>)}
                </ul>}
              </div>
              {controls && <MarketActions market={market} controls={controls}
                voidedDependents={dependents.filter(dependent => dependent.settlement?.status === "voided")} />}
            </article>;
          })}
        </section>
      </div>}
    {selected === "players" && <section id="players" className={`${card} scroll-mt-28`}>
      <h2 className={heading}>Players</h2>
      <form action="/admin" className="my-3 flex items-center gap-3">
        <input type="hidden" name="tab" value="players" />
        <input className={field} name="q" type="search" aria-label="Search players" placeholder="Name or Slack ID"
          maxLength={120} defaultValue={query} />
        <button className={action}>Search</button>
      </form>
      {!matches.length && <p className="m-0 text-text-2">No matching players.</p>}
      <ul className="m-0 list-none p-0">
        {matches.map(id => <li key={id} className="border-t border-line">
          <div className="relative flex justify-between gap-2 py-2 text-text">
            <strong className="break-words"><Player player={displayPlayer(id)} nameOnly admin
              className="after:absolute after:inset-0" /></strong>
            <span className="shrink-0 text-sm text-text-2">{number.format(getEntry(state.players, id)?.balance ?? 1000)} credits</span>
          </div>
        </li>)}
      </ul>
    </section>}
  </>;
}

export default function AdminPage({ searchParams }: { searchParams: ConsoleParams }) {
  return <PageMain><Suspense fallback={<p>Loading console…</p>}><Console searchParams={searchParams} /></Suspense></PageMain>;
}
