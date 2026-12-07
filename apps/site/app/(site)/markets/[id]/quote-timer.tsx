"use client";

import { remainingParts } from "@monyo-markets/contract/site-countdown";
import { useEffect, useState } from "react";

export function QuoteTimer({ expiresAt, remaining }: { expiresAt: number; remaining: number }) {
  const [left, setLeft] = useState(remaining);
  useEffect(() => {
    const update = () => {
      setLeft(expiresAt - Date.now());
      return expiresAt - Date.now() >= 1000;
    };
    if (!update()) return;
    const timer = window.setInterval(() => {
      if (!update()) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  const { minutes, seconds } = remainingParts(left);
  const pill = "rounded-[8px] border border-gold-line bg-gold-tint px-2 py-0.5 font-mono text-[12px] font-extrabold text-gold";
  return left < 1000
    ? <span className={pill}>Expired</span>
    : <span className={pill} role="timer">{String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}</span>;
}
