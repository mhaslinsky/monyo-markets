import { allowancePeriodStart, DEFAULT_ALLOWANCE_PERIOD, dueAllowanceGrant, retiredTitles, shopCatalog } from "@monyo-markets/contract";
import type { Player as PlayerAccount, PlayerDisplay } from "@monyo-markets/contract";
import { SHOP_PATH } from "@monyo-markets/site-server";
import { startingBalance } from "@monyo-markets/site-server/profile-content";
import type { ComponentProps } from "react";
import { shopRoute } from "../../../shop.ts";
import { ShopTab } from "./shop-tab.tsx";

export function ShopView({ account, player, now, session, initialView, children }: {
  account?: PlayerAccount; player: PlayerDisplay; now: number; session?: string;
} & Pick<ComponentProps<typeof ShopTab>, "initialView" | "children">) {
  const balance = account
    ? account.balance + (dueAllowanceGrant(account, allowancePeriodStart(now, DEFAULT_ALLOWANCE_PERIOD)) ?? 0)
    : startingBalance;
  const owned = account?.owned ?? [];
  return <ShopTab action={SHOP_PATH} csrf={session ? shopRoute().csrf(session) : undefined}
    catalog={shopCatalog} player={player} balance={balance} owned={owned}
    ownedTitles={retiredTitles.filter(item => owned.includes(item.id))} initialView={initialView}>
    {children}
  </ShopTab>;
}
