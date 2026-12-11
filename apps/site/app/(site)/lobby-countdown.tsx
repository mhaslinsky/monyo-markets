"use client";

import { HOUR, remainingParts } from "@monyo-markets/contract/site-countdown";
import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";

export function LobbyCountdown({ closeAt, remaining, label, date, children, compact = false }: {
  closeAt: string; remaining: number; label: string; date: string; children?: ReactNode; compact?: boolean;
}) {
  const [liveRemaining, setLiveRemaining] = useState<number | null>(null);
  useEffect(() => {
    const closes = Date.parse(closeAt);
    if (!Number.isFinite(closes)) return;

    function update() {
      const timeLeft = closes - Date.now();
      setLiveRemaining(timeLeft);
      return timeLeft >= 1000;
    }

    if (!update()) return;
    const timer = window.setInterval(() => {
      if (!update()) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [closeAt]);

  if (liveRemaining !== null && liveRemaining < 1000) {
    return <div className="clock" data-close-at={closeAt} role="group" aria-label="Closed">Closed{children}</div>;
  }

  const { days, hours, minutes, seconds } = remainingParts(liveRemaining ?? remaining);
  const timeCells = [[days, "days"], [hours, "hrs"], [minutes, "min"], [seconds, "sec"]] as const;
  const running = liveRemaining !== null;
  const start = compact ? days ? 0 : hours ? 1 : 2 : 0;
  const cells = timeCells.slice(start, compact ? start + 2 : running ? 4 : 3);
  const duration = [[days, "day"], [hours, "hour"], [minutes, "minute"]] as const;
  const words = duration.flatMap(([value, unit]) => value ? [`${value} ${unit}${value === 1 ? "" : "s"}`] : []);
  const compactClock = compact ? " max-w-none! justify-end! gap-x-1! [&_.clock-cell]:min-w-8! [&_.clock-cell]:rounded-md! [&_.clock-cell]:px-1! [&_.clock-cell]:py-1! [&_.clock-cell_b]:text-[14px]! [&_.clock-cell_small]:mt-0! [&_.clock-cell_small]:text-[7px]!" : "";
  return <div className={`clock${running && liveRemaining <= HOUR ? " is-final" : ""}${compactClock}`} data-close-at={closeAt}
    role={running ? "group" : undefined} aria-label={running ? `Closes in ${words.join(" ") || "less than a minute"}` : label}>
    {compact && <span className="text-[11px] font-bold text-text-2">Closes in</span>}
    {cells.map(([value, unit], index) => <Fragment key={unit}>
      {index > 0 && <i aria-hidden="true">:</i>}
      <span className={unit === "sec" ? "clock-cell clock-seconds" : "clock-cell"}><b>{String(value).padStart(2, "0")}</b><small>{unit}</small></span>
    </Fragment>)}
    {children}
    <span className={compact ? "sr-only" : "clock-when"}>{date}</span>
  </div>;
}
