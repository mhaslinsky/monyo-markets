import {
  allowancePeriodStart, bankruptcyEligibility, DEFAULT_ALLOWANCE_AMOUNT, DEFAULT_ALLOWANCE_PERIOD, DEFAULT_BANKRUPTCY_RESET, getEntry,
} from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { BANKRUPTCY_PATH } from "./bankruptcy-route.ts";
import type { BankruptcyPanel } from "./bankruptcy-route.ts";
import { html } from "./site-html.ts";

export type BankruptcyControls = { csrf: string; panel?: BankruptcyPanel };

const button = "btn btn-ghost min-h-11 border-0 font-[inherit]";
const danger = `${button} bg-no-tint! text-no!`;
const message = "m-0 text-[13px] text-text-2";

export function bankruptcyContent(state: State, viewer: string, now: number, { csrf, panel }: BankruptcyControls) {
  const player = getEntry(state.players, viewer);
  const prepared = player && player.allowancePeriodStart < allowancePeriodStart(now, DEFAULT_ALLOWANCE_PERIOD)
    ? { ...player, balance: player.balance + DEFAULT_ALLOWANCE_AMOUNT }
    : player;
  const eligibility = bankruptcyEligibility(state, viewer, prepared, now);
  const token = html`<input type="hidden" name="csrf" value="${csrf}">`;
  if (panel && "proof" in panel) {
    return html`<p class="${message}">Reset your balance to ${DEFAULT_BANKRUPTCY_RESET} credits?</p>
      <div class="flex flex-wrap gap-2">
        <form method="post" action="${BANKRUPTCY_PATH}">${token}
          <input type="hidden" name="confirmation" value="${panel.proof}">
          <button class="${danger}">Confirm reset</button>
        </form>
        <form method="post" action="${BANKRUPTCY_PATH}">${token}
          <button class="${button}" name="cancel" value="yes">Cancel</button>
        </form>
      </div>`;
  }
  return html`${panel ? html`<p role="status" class="${message} font-bold">${panel.notice}</p>` : ""}
    ${eligibility.reason ? html`<p class="${message}">${eligibility.reason}.</p>` : html`
      <form method="post" action="${BANKRUPTCY_PATH}">${token}
        <button class="${danger}">Reset to ${DEFAULT_BANKRUPTCY_RESET}</button>
      </form>`}`;
}
