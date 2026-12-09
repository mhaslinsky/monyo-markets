"use client";

import { HOUR, remainingParts } from "@monyo-markets/contract/site-countdown";
import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";

export function LobbyCountdown({ closeAt, remaining, label, date, children }: {
  closeAt: string; remaining: number; label: string; date: string; children?: ReactNode;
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
  const cells = [[days, "days"], [hours, "hrs"], [minutes, "min"]] as const;
  const duration = [[days, "day"], [hours, "hour"], [minutes, "minute"]] as const;
  const words = duration.flatMap(([value, unit]) => value ? [`${value} ${unit}${value === 1 ? "" : "s"}`] : []);
  const running = liveRemaining !== null;
  return <div className={running && liveRemaining <= HOUR ? "clock is-final" : "clock"} data-close-at={closeAt}
    role={running ? "group" : undefined} aria-label={running ? `Closes in ${words.join(" ") || "less than a minute"}` : label}>
    {cells.map(([value, unit], index) => <Fragment key={unit}>
      {index > 0 && <i aria-hidden="true">:</i>}
      <span className="clock-cell"><b>{String(value).padStart(2, "0")}</b><small>{unit}</small></span>
    </Fragment>)}
    {running && <><i aria-hidden="true">:</i>
      <span className="clock-cell clock-seconds"><b>{String(seconds).padStart(2, "0")}</b><small>sec</small></span></>}
    {children}
    <span className="clock-when">{date}</span>
  </div>;
}
