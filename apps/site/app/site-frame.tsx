"use client";

import { usePathname } from "next/navigation.js";
import { createContext, Suspense, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { SiteChrome } from "./site-chrome.tsx";
import { newestShell } from "./site-display.ts";
import type { ShellDisplay } from "./site-display.ts";
import { siteRoute } from "./site-route.ts";

const ShellWriter = createContext<((display: ShellDisplay) => void) | null>(null);

function PathnameObserver({ write }: { write: (pathname: string | null) => void }) {
  const pathname = usePathname();
  useEffect(() => write(pathname), [pathname, write]);
  return null;
}

export function SiteFrame({ pathname, display, children }: {
  pathname: string | null; display: ShellDisplay; children: ReactNode;
}) {
  const [path, setPath] = useState(pathname);
  const [stored, setStored] = useState(display);
  const write = useCallback((incoming: ShellDisplay) => setStored(current => newestShell(current, incoming)), []);
  const current = newestShell(stored, display);
  useEffect(() => write(display), [display, write]);
  const route = siteRoute(path, current.viewerId);
  return <ShellWriter.Provider value={write}>
    <Suspense fallback={null}><PathnameObserver write={setPath} /></Suspense>
    <SiteChrome page={route.page} current={current.viewerId ? route.tab : undefined} display={current}
      bonyoShades={current.filledBuyPath !== undefined && current.filledBuyPath === path}>{children}</SiteChrome>
  </ShellWriter.Provider>;
}

export function ShellData({ display }: { display: ShellDisplay }) {
  const write = useContext(ShellWriter);
  useEffect(() => { write?.(display); }, [display, write]);
  return null;
}
