import { AUDIT_REASON_LIMIT, findMarket, getEntry, isAdminId, isUnsettled, number, playerEquity, positions, resolvePlayer } from "@monyo-markets/contract";
import { adminPlayerPath, PLAYER_ADMIN_COOKIE } from "@monyo-markets/site-server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { playerAdministration } from "../../../../../player-admin.ts";
import { readSitePage } from "../../../../../site-page-request.ts";
import { Player } from "../../../player.tsx";
import { PageMain } from "../../../page-main.tsx";

export const metadata = { title: "Manage player · Monyo Markets" };

const card = "min-w-0 rounded-[16px] border border-line bg-surface p-4 [box-shadow:var(--shadow)]";
const heading = "m-0 text-lg font-extrabold";
const field = "w-full rounded-[10px] border border-line bg-surface p-2 font-[inherit] text-inherit";
const button = "btn btn-ghost border-0 bg-transparent p-0 font-[inherit]";
const primary = `${button} bg-hype/15! px-3! text-text!`;
const muted = "m-0 text-sm text-text-2";
const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });
const auditNames: Record<string, string> = {
  adjustBalance: "Balance adjusted", undoBankruptcy: "Bankruptcy undone", resetPlayer: "Player reset",
  setAdmin: "Admin role changed", setModerator: "Moderator role changed",
};

const reasonField = <label className="grid gap-1 text-sm font-bold">Reason
  <input name="reason" required maxLength={AUDIT_REASON_LIMIT} className={field} />
</label>;

async function PlayerAdmin({ params }: { params: Promise<{ id: string }> }) {
  const { access, state, now, config } = await readSitePage();
  if (!access || !state || !state.admins?.includes(access.userId)) return null;
  const { id } = await params;
  if (!isAdminId(id) || id.length > 32) notFound();
  const player = getEntry(state.players, id);
  if (!player && !access.directory.members.has(id) && !state.admins.includes(id) && !state.moderators?.includes(id)) notFound();

  const admin = state.admins.includes(id);
  const moderator = state.moderators?.includes(id) === true;
  const { profiles } = access.directory;
  const display = resolvePlayer(id, profiles);
  const held = positions(state, id, now).filter(position => Object.values(position.shares).some(shares => shares > 0));
  const audit = (state.auditLog ?? []).filter(entry => entry.subject === id);
  const route = playerAdministration();
  const panel = route.panel({ userId: access.userId, session: access.session, playerId: id }, access.cookies.get(PLAYER_ADMIN_COOKIE));
  const pending = panel?.pending;
  const action = adminPlayerPath(id) + "/submit";
  const csrf = <input type="hidden" name="csrf" value={route.csrf(access.session)} />;
  const adminLabel = admin ? "Remove admin" : "Make admin";
  const moderatorLabel = moderator ? "Remove moderator" : "Make moderator";
  const actions = [
    ...(player ? [
      { kind: "undoBankruptcy", label: "Undo bankruptcy" },
      { kind: "resetPlayer", label: "Reset player" },
    ] : []),
    { kind: "setAdmin", enabled: !admin, label: adminLabel },
    { kind: "setModerator", enabled: !moderator, label: moderatorLabel },
  ];
  const change = pending?.change;
  const confirmationTitle = change?.kind === "adjustBalance" ? (change.delta > 0 ? "Grant credits" : "Deduct credits")
    : change?.kind === "setAdmin" ? (change.enabled ? "Make admin" : "Remove admin")
    : change?.kind === "setModerator" ? (change.enabled ? "Make moderator" : "Remove moderator")
    : change?.kind === "resetPlayer" ? "Reset player" : "Undo bankruptcy";

  return <div className="grid gap-4">
    <a href="/admin?tab=players#players" className="w-fit text-sm font-bold text-text underline underline-offset-4">Back to admin</a>
    <section className={`${card} bg-player-card`}>
      <p className={muted}>{id}</p>
      <h1 className="m-0 wrap-anywhere text-3xl font-black"><Player player={display} nameOnly noLink /></h1>
      <p className={muted}>{admin && moderator ? "Admin · Moderator" : admin ? "Admin" : moderator ? "Moderator" : "Player"}</p>
      <dl className="m-0 mt-4 grid grid-cols-3 gap-2">
        <div><dt className={muted}>Balance</dt><dd className="m-0 font-extrabold">{player ? number.format(player.balance) + " cr" : "No balance"}</dd></div>
        {player && <div><dt className={muted}>Equity</dt><dd className="m-0 font-extrabold">{number.format(playerEquity(Object.values(state.markets).filter(isUnsettled), id, player.balance))} cr</dd></div>}
        <div><dt className={muted}>Bankruptcies</dt><dd className="m-0 font-extrabold">{player?.bankruptcyCount ?? 0}</dd></div>
        <div><dt className={muted}>Positions</dt><dd className="m-0 font-extrabold">{held.length}</dd></div>
      </dl>
    </section>
    {panel?.notice && <p role="status" className="m-0 rounded-[10px] bg-no-tint p-3 text-sm font-bold text-no">{panel.notice}</p>}
    {config.action && (pending ? <section className={`${card} grid gap-3`}>
      <h2 className={heading}>Confirm {confirmationTitle.toLowerCase()}</h2>
      {pending.balance && <dl className="m-0 grid grid-cols-2 gap-3">
        <div><dt className={muted}>Before</dt><dd className="m-0 text-xl font-extrabold">{number.format(pending.balance.before)} cr</dd></div>
        <div><dt className={muted}>After</dt><dd className="m-0 text-xl font-extrabold">{number.format(pending.balance.after)} cr</dd></div>
      </dl>}
      {pending.change.kind === "resetPlayer" && <p className={muted}>This resets the balance and bankruptcy history and clears pending quotes.</p>}
      <p className={`${muted} wrap-anywhere`}>{pending.change.reason}</p>
      <div className="flex flex-wrap gap-3">
        <form method="post" action={action}>
          {csrf}<input type="hidden" name="confirmation" value={pending.proof} /><button className={primary}>Confirm</button>
        </form>
        <form method="post" action={action}>
          {csrf}<input type="hidden" name="kind" value="cancel" /><button className={button}>Cancel</button>
        </form>
      </div>
    </section> : <div className="grid gap-4 md:grid-cols-2 md:items-start">
      {player && <section className={`${card} border-t-2 border-t-hype`}>
        <h2 className={heading}>Adjust credits</h2>
        <form method="post" action={action} className="mt-3 grid gap-3">
          {csrf}<input type="hidden" name="kind" value="adjustBalance" />
          <div className="flex flex-wrap gap-4 text-sm font-bold">
            <label><input type="radio" name="direction" value="grant" defaultChecked /> Grant</label>
            <label><input type="radio" name="direction" value="deduct" /> Deduct</label>
          </div>
          <label className="grid gap-1 text-sm font-bold">Amount
            <input className={field} type="number" name="amount" min={1} step={1} required />
          </label>
          {reasonField}
          <button className={`${primary} justify-self-start`}>Review adjustment</button>
        </form>
      </section>}
      <section className={card}>
        <h2 className={heading}>Account actions</h2>
        {actions.map(({ kind, label, enabled }) => <details key={kind} className="mt-2 border-t border-line pt-2">
          <summary className="cursor-pointer py-1 text-sm font-bold">{label}</summary>
          <form method="post" action={action} className="grid gap-2 py-2">
            {csrf}<input type="hidden" name="kind" value={kind} />
            {enabled !== undefined && <input type="hidden" name="enabled" value={String(enabled)} />}
            {reasonField}
            <button className={`${button} justify-self-start`}>Review {label.toLowerCase()}</button>
          </form>
        </details>)}
      </section>
    </div>)}
    <div className="grid gap-4 md:grid-cols-2 md:items-start">
      <section className={card}>
        <h2 className={heading}>Positions</h2>
        {!held.length && <p className={muted}>No positions</p>}
        {held.map(position => <div key={position.marketId} className="mt-2 grid gap-1 border-t border-line pt-2">
          <a href={`/markets/${encodeURIComponent(position.marketId)}`} className="wrap-anywhere font-bold text-text underline">
            {findMarket(state, position.marketId)?.question ?? position.marketId}
          </a>
          <span className={muted}>{position.status} · {Object.entries(position.shares).filter(([, shares]) => shares > 0)
            .map(([side, shares]) => `${number.format(shares)} ${side}`).join(", ")}</span>
        </div>)}
      </section>
      <section className={card}>
        <h2 className={heading}>Audit history</h2>
        {!audit.length && <p className={muted}>No audit entries</p>}
        {audit.map((entry, index) => <article key={entry.requestId ?? index} className="mt-2 grid gap-1 border-t border-line pt-2">
          <h3 className="m-0 text-sm font-extrabold">{Object.hasOwn(auditNames, entry.action) ? auditNames[entry.action] : entry.action}</h3>
          <p className={muted}><Player player={resolvePlayer(entry.adminId, profiles)} nameOnly /> · <time dateTime={entry.at}>{time.format(new Date(entry.at))} ET</time></p>
          {"changes" in entry && entry.changes.map(({ field, before, after }) => <p key={field.join(".")} className={`${muted} wrap-anywhere`}>
            {field.join(" · ")} {String(before)} → {String(after)}
          </p>)}
          {entry.reason && <p className="m-0 wrap-anywhere text-sm">{entry.reason}</p>}
        </article>)}
      </section>
    </div>
  </div>;
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PageMain><Suspense fallback={null}><PlayerAdmin params={params} /></Suspense></PageMain>;
}
