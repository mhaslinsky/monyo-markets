import { createHash, randomUUID } from "node:crypto";
import { allowancePeriodStart, canSeeCosmetics, DEFAULT_ALLOWANCE_PERIOD, dueAllowanceGrant, getEntry, isPushPublicKey, shopCatalog } from "@monyo-markets/contract";
import { htmlString, renderProfileContent, startingBalance } from "@monyo-markets/site-server/profile-content";
import { actionCsrf, BANKRUPTCY_COOKIE, SHOP_PATH } from "@monyo-markets/site-server";
import { bankruptcyRoute } from "../../../bankruptcy.ts";
import { shopRoute } from "../../../shop.ts";
import { cache, Suspense } from "react";
import { readSitePage } from "../../../site-page-request.ts";
import { RefreshOnShow } from "../../refresh-on-show.tsx";
import { ShellData } from "../../site-frame.tsx";
import { PageMain } from "../page-main.tsx";
import { ShopTab } from "../me/shop-tab.tsx";
import { PhoneNotifications } from "../me/phone-notifications.tsx";
import { ProfileLinks } from "./profile-links.tsx";

const readProfile = cache(async () => {
  const { access, profile, now, display, displayPlayer, missing, config } = await readSitePage();
  if (missing) throw new Error("Missing profile snapshot checked by proxy");
  if (!access) return { display };
  if (!profile || profile.viewer !== access.userId) throw new Error("Missing profile snapshot checked by proxy");
  return { profile: { ...profile, displayPlayer, now }, display, access, config };
});

export async function profileMetadata() {
  const { profile } = await readProfile();
  if (!profile) return {};
  const { subject, viewer, displayPlayer } = profile;
  return { title: `${subject === viewer ? "Me" : displayPlayer(subject).name} · Monyo Markets` };
}

const layout = "grid gap-[18px] min-[1000px]:grid-cols-[384px_minmax(0,1fr)] min-[1000px]:items-start min-[1000px]:gap-6";

async function ProfileIsland({ ownRoute }: { ownRoute: boolean }) {
  const { profile, display, access, config } = await readProfile();
  if (!profile) return <ShellData display={display} />;
  const { state, viewer, subject, displayPlayer, now } = profile;
  const route = ownRoute && viewer === subject && config?.action && access ? bankruptcyRoute() : undefined;
  const bankruptcy = route && access ? {
    csrf: route.csrf(access.session),
    panel: route.panel(access, access.cookies.get(BANKRUPTCY_COOKIE)),
  } : undefined;
  const { content } = renderProfileContent(state, viewer, subject, displayPlayer, now,
    ownRoute ? "me" : `player-${subject}`, undefined, bankruptcy);
  const player = getEntry(state.players, viewer);
  const showShop = ownRoute && viewer === subject && access && canSeeCosmetics(state, viewer);
  const purchaseBalance = player
    ? player.balance + (dueAllowanceGrant(player, allowancePeriodStart(now, DEFAULT_ALLOWANCE_PERIOD)) ?? 0)
    : startingBalance;
  const showSettings = ownRoute && viewer === subject && access && config?.action;
  const resultDms = player?.notifications?.resultDms === true;
  const profileLinks = <>
    {showSettings && <form method="post" action="/me/notifications"
      className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
      <input type="hidden" name="csrf" value={actionCsrf(config.secret).token(access.session)} />
      <input type="hidden" name="requestId" value={randomUUID()} />
      <div>
        <p className="text-sm font-bold">Result DMs</p>
        <p id="result-dms-label" className="text-xs text-text-2">DM me when my markets settle</p>
      </div>
      <button type="submit" role="switch" aria-checked={resultDms} aria-labelledby="result-dms-label"
        name="enabled" value={resultDms ? "off" : "on"}
        className="flex min-h-11 items-center gap-2 rounded-full border border-line px-3 text-xs font-bold hover:border-gold focus-visible:outline-2 focus-visible:outline-gold">
        <span aria-hidden="true" className={`flex h-5 w-9 items-center rounded-full px-0.5 ${resultDms ? "justify-end bg-gold-fill" : "bg-surface-3"}`}>
          <span className={`size-4 rounded-full ${resultDms ? "bg-surface" : "bg-text-2"}`} />
        </span>
        {resultDms ? "On" : "Off"}
      </button>
    </form>}
    {showSettings && isPushPublicKey(config.vapidPublicKey) && <PhoneNotifications
      csrf={actionCsrf(config.secret).token(access.session)} publicKey={config.vapidPublicKey}
      savedDevices={player?.notifications?.resultPush?.map(({ endpoint }) => createHash("sha256").update(endpoint).digest("hex")) ?? []} />}
    <ProfileLinks className={layout} html={htmlString(content)} />
    {viewer === subject && <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>}
  </>;
  return <>
    <ShellData display={display} />
    {showShop ? <ShopTab action={SHOP_PATH} csrf={config?.action ? shopRoute().csrf(access.session) : undefined}
      catalog={shopCatalog} player={displayPlayer(viewer)} balance={purchaseBalance} owned={player?.owned ?? []}>
      {profileLinks}
    </ShopTab> : profileLinks}
  </>;
}

export function ProfilePage({ own = false }: { own?: boolean }) {
  return <PageMain className="profile-main">
    <RefreshOnShow />
    <Suspense fallback={<div className={layout}><p className="text-[12px] text-text-2">Loading profile…</p></div>}>
      <ProfileIsland ownRoute={own} />
    </Suspense>
  </PageMain>;
}
