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

export function ManageMarket({ access, market, state, now }: { access: Access; market: Market; state: State; now: number }) {
  const management = marketManagement();
  const viewer = { session: access.session, userId: access.userId, marketId: market.id };
  const panel = management.panel(viewer, access.cookies.get(MANAGE_COOKIE));
  const controls = marketControls(state, market, access.userId, now);
  const hasControls = controls.resolve || controls.void || controls.close || controls.exclude;
  const action = `${marketPath(market.id)}/manage`;
  const csrf = <input type="hidden" name="csrf" value={management.csrf(access.session)} />;
  const hidden = (kind: string, requestId = management.requestId()) => <>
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

  return <>
    {panel?.notice && <p role="status" className="m-0 rounded-[10px] bg-no-tint p-3 text-sm font-bold text-no">{panel.notice}</p>}
    {hasControls && <details open={Boolean(pending || panel?.notice)}
      className="rounded-[16px] border border-line bg-surface px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-extrabold">
        <Icon name="lock" />Manage market
        <span aria-hidden="true" className="ml-auto text-text-2">⌄</span>
      </summary>
      {pending?.decision ? <div className="mt-3 grid gap-2 border-t border-line pt-3">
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
      </div> : <div className="mt-3 grid gap-2 border-t border-line pt-2">
        {controls.resolve && <details>
          <summary className={summary}>Resolve</summary>
          <form method="post" action={action} className="grid justify-items-start gap-2">
            {hidden("resolve")}
            <label className="grid w-full gap-1 text-sm">Winner
              <select name="winner" required defaultValue="" className={field}>
                <option value="" disabled>Select a winner</option>
                {(market.choices ?? ["YES", "NO"]).map(choice => <option key={choice}>{choice}</option>)}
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
    </details>}
  </>;
}
