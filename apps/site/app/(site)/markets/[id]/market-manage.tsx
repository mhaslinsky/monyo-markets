import { AUDIT_REASON_LIMIT, isAdminId } from "@monyo-markets/contract";
import type { Market, State } from "@monyo-markets/contract";
import { MANAGE_COOKIE, marketControls, marketPath } from "@monyo-markets/site-server";
import type { protectedSession } from "../../../../auth.ts";
import { marketManagement } from "../../../../manage.ts";
import { Icon } from "../../lobby-cards.tsx";

type Access = Extract<ReturnType<typeof protectedSession>, { userId: string }>;
const button = "btn btn-ghost border-0 font-[inherit]";
const danger = `${button} bg-no-tint! text-no!`;
const field = "w-full rounded-[10px] border border-line bg-surface p-2 font-[inherit] text-inherit";
const summary = "cursor-pointer py-2 text-sm font-bold";
const sheet = "absolute top-full right-0 z-20 w-[300px] max-w-[calc(100vw-32px)] rounded-[12px] border border-line-2 bg-surface p-3.5 [box-shadow:var(--shadow)]";

export function ManageMarket({ access, market, state, now, initiallyOpen }: {
  access: Access; market: Market; state: State; now: number; initiallyOpen: boolean;
}) {
  const management = marketManagement();
  const viewer = { session: access.session, userId: access.userId, marketId: market.id };
  const panel = management.panel(viewer, access.cookies.get(MANAGE_COOKIE));
  const controls = marketControls(state, market, access.userId, now);
  const hasControls = controls.resolve || controls.void || controls.close || controls.exclude || controls.clearCreatorBetLock;
  const action = `${marketPath(market.id)}/manage`;
  const csrf = <input type="hidden" name="csrf" value={management.csrf(access.session)} />;
  const hidden = (kind: string, requestId: string = management.requestId()) => <>
    {csrf}<input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="request" value={requestId} />
  </>;
  const pending = panel?.decision && controls[panel.decision.kind] ? panel : undefined;
  const { profiles, members } = access.directory;
  const people = controls.exclude
    ? [...new Set([...members].filter(isAdminId).concat(market.excludedIds))]
      .map(id => ({ id, name: profiles.get(id)?.name ?? id }))
      .sort((left, right) => left.name.localeCompare(right.name))
    : [];

  const notice = panel?.notice && <p role="status" className="m-0 rounded-[10px] bg-no-tint p-3 text-sm font-bold text-no">{panel.notice}</p>;
  if (!hasControls) return notice ? <div className="relative"><div className={sheet}>{notice}</div></div> : null;

  return <details id="manage-market" open={initiallyOpen || Boolean(pending || notice)} className="relative shrink-0 scroll-mt-28">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[12px] font-extrabold text-text-2 wide:text-[13px]">
      <Icon name="lock" />Manage market
      <span aria-hidden="true">⌄</span>
    </summary>
    <div className={sheet}>
      {notice}
      {pending?.decision ? <div className="grid gap-2">
        <p className="m-0 text-sm font-bold">
          {pending.decision.kind === "resolve" ? `Resolve with ${pending.decision.winner} as winner?` : "Void this market?"}
        </p>
        {pending.decision.kind === "void" && <p className="m-0 text-sm text-text-2">All trades will be reversed.</p>}
        <div className="flex flex-wrap gap-2">
          <form method="post" action={action}>
            {hidden(pending.decision.kind, pending.requestId)}
            {pending.decision.kind === "resolve" && <input type="hidden" name="winner" value={pending.decision.winner} />}
            <input type="hidden" name="confirmation" value={pending.proof} />
            <button className={pending.decision.kind === "void" ? danger : button}>
              {pending.decision.kind === "resolve" ? "Confirm resolution" : "Confirm void"}
            </button>
          </form>
          <form method="post" action={action}>
            {csrf}<input type="hidden" name="kind" value="cancel" /><button className={button}>Cancel</button>
          </form>
        </div>
      </div> : <div className="grid gap-2">
        {controls.resolve && <details>
          <summary className={summary}>Resolve</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("resolve")}
            <label className="grid w-full gap-1 text-sm">Winner
              <select name="winner" required defaultValue="" className={field}>
                <option value="" disabled>Select a winner</option>
                {(market.choices ?? ["YES", "NO"]).map(choice => <option key={choice} value={choice}>{choice}</option>)}
              </select>
            </label>
            <button className={button}>Review resolution</button>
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
              {people.map(({ id, name }) => <label key={id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={`exclude-${id}`} defaultChecked={market.excludedIds.includes(id)} />{name}
              </label>)}
            </div>
            <button className={button}>Save exclusions</button>
          </form>
        </details>}
        {controls.void && <form method="post" action={action} className="border-t border-line pt-2">
          {hidden("void")}<button className={danger}>Void market</button>
        </form>}
      </div>}
    </div>
  </details>;
}
