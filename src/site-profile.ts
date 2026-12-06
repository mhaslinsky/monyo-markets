import { getEntry } from "@monyo-markets/contract";
import type { SiteTheme, State } from "@monyo-markets/contract";
import type { Profiles } from "@monyo-markets/contract/profile-view";
import { renderProfileContent, startingBalance } from "@monyo-markets/site-server/profile-content";
import { document, html } from "./site-html.ts";
import { nav, siteHeader } from "./site-lobby.ts";

export function renderProfile(state: State, viewer: string, subject: string, profiles: Profiles, now: number,
  logError?: Parameters<typeof renderProfileContent>[5],
  theme?: SiteTheme,
): string {
  const own = viewer === subject;
  const active = own ? "me" : null;
  const { entries, content } = renderProfileContent(state, viewer, subject, profiles, now, logError);
  const name = profiles.get(subject)?.name ?? subject;
  return document(`${own ? "Me" : name} · Monyo Markets`, html`
    ${siteHeader(viewer, getEntry(state.players, viewer)?.balance ?? startingBalance, profiles, entries, active)}
    <main class="wrap main">
      <div class="pf-layout">${content}
      </div>
    </main>
    ${nav(true, entries.filter((entry) => entry.status !== "locked").length, active)}`, "p-profile", theme);
}
