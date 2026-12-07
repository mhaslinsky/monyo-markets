"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createBonyoIdleTimer, type BonyoClip } from "./bonyo-idle-timer.ts";

const strips = [
  { clip: "idle", height: 6000, size: "h-[3000%]", animation: "motion-safe:animate-bonyo-frames" },
  { clip: "coin-flip", height: 5600, size: "h-[2800%]", animation: "motion-safe:animate-bonyo-coin-frames" },
] as const;

export function BonyoIdle({ children }: { children: ReactNode }) {
  const [playing, setPlaying] = useState<BonyoClip | null>(null);
  const [stripsLoaded, setStripsLoaded] = useState<Partial<Record<BonyoClip, boolean>>>({});
  const timer = useRef<ReturnType<typeof createBonyoIdleTimer> | null>(null);
  const active = playing && stripsLoaded[playing] ? playing : null;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const idle = createBonyoIdleTimer(next => {
      if (next) setStripsLoaded(previous => previous[next] === undefined ? { ...previous, [next]: false } : previous);
      setPlaying(next);
    });
    timer.current = idle;
    const update = () => idle.update(!document.hidden, motion.matches);
    update();
    document.addEventListener("visibilitychange", update);
    motion.addEventListener("change", update);
    return () => {
      idle.dispose();
      timer.current = null;
      document.removeEventListener("visibilitychange", update);
      motion.removeEventListener("change", update);
    };
  }, []);

  return <span className="group/bonyo-idle absolute inset-0" data-playing={active ?? undefined}>
    <img className="absolute inset-0 size-full motion-safe:group-data-playing/bonyo-idle:invisible" src="/bonyo-idle-still.webp"
      alt="" width={158} height={200} draggable={false} />
    <span className="pointer-events-none absolute inset-0 overflow-hidden">
      {strips.map(({ clip, height, size, animation }) => stripsLoaded[clip] !== undefined &&
        <img key={clip}
          className={`absolute top-0 left-0 ${size} w-full max-w-none ${active === clip ? `${animation} motion-reduce:invisible` : "invisible"}`}
          src={`/bonyo-${clip}-frames.webp`} width={158} height={height} alt="" draggable={false}
          onLoad={() => setStripsLoaded(previous => ({ ...previous, [clip]: true }))}
          onError={() => {
            setStripsLoaded(previous => ({ ...previous, [clip]: undefined }));
            if (playing === clip) timer.current?.finish();
          }}
          onAnimationEnd={() => { if (active === clip) timer.current?.finish(); }} />
      )}
    </span>
    <span className={`pointer-events-none absolute inset-0 ${active === "coin-flip" ? "motion-safe:animate-bonyo-coin-canopy" : ""}`}>
      {children}
    </span>
  </span>;
}
