import { Suspense } from "react";
import type { ReactNode } from "react";
import { getEntry } from "@monyo-markets/contract";
import { actionCsrf, patchNotes } from "@monyo-markets/site-server";
import { readSitePage } from "../../site-page-request.ts";
import { SiteChrome } from "../site-chrome.tsx";
import { SiteFrame } from "../site-frame.tsx";
import { PatchNotesDialog } from "./patch-notes-dialog.tsx";

async function ResolvedSite({ children }: { children: ReactNode }) {
  const { pathname, display, access, state, config } = await readSitePage();
  const newestId = patchNotes[0].id;
  const seen = access && state ? getEntry(state.players, access.userId)?.notesSeen : undefined;
  return <SiteFrame display={display} pathname={pathname}>
    {children}
    {access && state && config.action && (seen ?? 0) < newestId &&
      <PatchNotesDialog key={access.userId} newestId={newestId} csrf={actionCsrf(config.secret).token(access.session)}
        entries={seen === undefined ? undefined : patchNotes.filter(({ id }) => id > seen).slice(0, 3)} />}
  </SiteFrame>;
}

export default function SiteLayout({ children, noScript }: { children: ReactNode; noScript: ReactNode }) {
  return <Suspense fallback={<SiteChrome page="p-markets">{noScript}</SiteChrome>}><ResolvedSite>{children}</ResolvedSite></Suspense>;
}
