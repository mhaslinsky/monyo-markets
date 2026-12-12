import { getEntry } from "@monyo-markets/contract";
import { notFound } from "next/navigation";
import { readSitePage } from "../../../site-page-request.ts";
import { RefreshOnShow } from "../../refresh-on-show.tsx";
import { ShellData } from "../../site-frame.tsx";
import { ShopView } from "../me/shop-view.tsx";
import { PageMain } from "../page-main.tsx";

export const metadata = { title: "Shop · Monyo Markets" };

export default async function ShopPage() {
  const { access, state, display, displayPlayer, showCosmetics, config, now } = await readSitePage();
  if (!access || !state || !displayPlayer || !showCosmetics) notFound();
  const { userId, session } = access;
  return <PageMain className="profile-main">
    <RefreshOnShow />
    <ShellData display={display} />
    <ShopView initialView="shop" session={config.action ? session : undefined}
      player={displayPlayer(userId)} account={getEntry(state.players, userId)} now={now} />
  </PageMain>;
}
