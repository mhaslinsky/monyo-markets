import { activeTheme, getEntry } from "@monyo-markets/contract";
import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";
import { htmlString, renderProfileContent, startingBalance } from "@monyo-markets/site-server/profile-content";
import { headers } from "next/headers";
import { connection } from "next/server.js";
import { cache, Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../../auth.ts";
import { currentSiteRequest } from "../../instrumentation-node.ts";
import { avatar } from "../lobby-cards.tsx";
import { LoadingWallet, OddsTicker, SiteShell, Wallet } from "../site-chrome.tsx";

const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;

const readProfile = cache(async () => {
  const access = protectedSession(await headers());
  if (access.refusal) return undefined;
  await connection();
  const profile = currentSiteRequest()?.profile;
  if (!profile || profile.viewer !== access.userId) throw new Error("Missing profile snapshot checked by proxy");
  return { ...profile, profiles: access.directory.profiles, now: Date.now() };
});

export async function profileMetadata() {
  const profile = await readProfile();
  if (!profile) return {};
  const { subject, viewer, profiles } = profile;
  return { title: `${subject === viewer ? "Me" : profiles.get(subject)?.name ?? subject} · Monyo Markets` };
}

const layout = "grid gap-[18px] min-[1000px]:grid-cols-[384px_minmax(0,1fr)] min-[1000px]:items-start min-[1000px]:gap-6";

function ProfileShell({ own, theme, entries, wallet, content }: {
  own: boolean; theme?: SiteTheme; entries?: LobbyMarket[]; wallet?: ReactNode; content?: ReturnType<typeof renderProfileContent>["content"];
}) {
  const openCount = entries?.filter(entry => entry.status !== "locked").length ?? 0;
  return <SiteShell page="p-profile" theme={theme} current={own ? "me" : undefined} openCount={openCount}
    wallet={wallet ?? <LoadingWallet />} ticker={<OddsTicker entries={entries} />}>
    {content ? <div className={layout} dangerouslySetInnerHTML={{ __html: htmlString(content) }} />
      : <div className={layout}><p className="text-[12px] text-text-2">Loading profile…</p></div>}
    {own && content && <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>}
  </SiteShell>;
}

async function ProfileIsland({ ownRoute }: { ownRoute: boolean }) {
  const profile = await readProfile();
  if (!profile) return null;
  const { state, viewer, subject, profiles, now } = profile;
  const own = viewer === subject;
  const { entries, content } = renderProfileContent(state, viewer, subject, profiles, now,
    ownRoute ? "me" : `player-${subject}`);
  const balance = getEntry(state.players, viewer)?.balance ?? startingBalance;
  return <ProfileShell own={own} theme={activeTheme(now, state.themeOverride)} entries={entries}
    wallet={<Wallet balance={balance} avatar={avatar(viewer, profiles, true)} />} content={content} />;
}

export function ProfilePage({ own = false }: { own?: boolean }) {
  return <Suspense fallback={<ProfileShell own={own} />}>
    <ProfileIsland ownRoute={own} />
  </Suspense>;
}
