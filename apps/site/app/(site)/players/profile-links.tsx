"use client";

import { useRouter } from "next/navigation.js";
import type { MouseEvent, ReactNode } from "react";

export function ProfileLinks({ className, children }: { className: string; children: ReactNode }) {
  const router = useRouter();
  function followMarket(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    const href = anchor?.getAttribute("href");
    if (!href?.startsWith("/markets/")) return;
    event.preventDefault();
    router.push(href);
  }
  return <div className={className} onClick={followMarket}>{children}</div>;
}
