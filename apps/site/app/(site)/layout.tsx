import { Suspense } from "react";
import type { ReactNode } from "react";
import { readSitePage } from "../../site-page-request.ts";
import { SiteChrome } from "../site-chrome.tsx";
import { SiteFrame } from "../site-frame.tsx";

async function ResolvedSite({ children }: { children: ReactNode }) {
  const { pathname, display } = await readSitePage();
  return <SiteFrame display={display} pathname={pathname}>{children}</SiteFrame>;
}

export default function SiteLayout({ children, noScript }: { children: ReactNode; noScript: ReactNode }) {
  return <Suspense fallback={<SiteChrome page="p-markets">{noScript}</SiteChrome>}><ResolvedSite>{children}</ResolvedSite></Suspense>;
}
