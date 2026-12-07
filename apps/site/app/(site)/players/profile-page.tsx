import { htmlString, renderProfileContent } from "@monyo-markets/site-server/profile-content";
import { cache, Suspense } from "react";
import { readSitePage } from "../../../site-page-request.ts";
import { RefreshOnShow } from "../../refresh-on-show.tsx";
import { ShellData } from "../../site-frame.tsx";
import { PageMain } from "../page-main.tsx";

import { profileMarkup } from "./profile-markup.tsx";

const readProfile = cache(async () => {
  const { access, profile, now, display, missing } = await readSitePage();
  if (missing) throw new Error("Missing profile snapshot checked by proxy");
  if (!access) return { display };
  if (!profile || profile.viewer !== access.userId) throw new Error("Missing profile snapshot checked by proxy");
  return { profile: { ...profile, profiles: access.directory.profiles, now }, display };
});

export async function profileMetadata() {
  const { profile } = await readProfile();
  if (!profile) return {};
  const { subject, viewer, profiles } = profile;
  return { title: `${subject === viewer ? "Me" : profiles.get(subject)?.name ?? subject} · Monyo Markets` };
}

const layout = "grid gap-[18px] min-[1000px]:grid-cols-[384px_minmax(0,1fr)] min-[1000px]:items-start min-[1000px]:gap-6";

async function ProfileIsland({ ownRoute }: { ownRoute: boolean }) {
  const { profile, display } = await readProfile();
  if (!profile) return <ShellData display={display} />;
  const { state, viewer, subject, profiles, now } = profile;
  const { content } = renderProfileContent(state, viewer, subject, profiles, now,
    ownRoute ? "me" : `player-${subject}`);
  return <>
    <ShellData display={display} />
    <div className={layout}>{profileMarkup(htmlString(content))}</div>
    {viewer === subject && <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>}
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
