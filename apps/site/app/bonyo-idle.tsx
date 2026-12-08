"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createBonyoIdleTimer } from "./bonyo-idle-timer.ts";

export function BonyoIdle({ children }: { children: ReactNode }) {
  const [motionAllowed, setMotionAllowed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [idleLoaded, setIdleLoaded] = useState(false);
  const [coinLoaded, setCoinLoaded] = useState<boolean | undefined>();
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof createBonyoIdleTimer> | null>(null);
  const coinActive = motionAllowed && visible && playing && coinLoaded;
  const idleActive = motionAllowed && idleLoaded && !coinActive;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const idle = createBonyoIdleTimer(clip => {
      if (clip) setCoinLoaded(previous => previous ?? false);
      setPlaying(clip !== null);
    });
    timer.current = idle;
    const update = () => {
      setMotionAllowed(!motion.matches);
      setVisible(!document.hidden);
      if (motion.matches) setIdleLoaded(false);
      idle.update(!document.hidden, motion.matches);
    };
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

  return <span className="group/bonyo-idle absolute inset-0" data-playing={coinActive ? "coin-flip" : idleActive ? "idle" : undefined}>
    <img className="absolute inset-0 size-full motion-safe:group-data-playing/bonyo-idle:invisible" src="/bonyo-idle-still.webp"
      alt="" width={158} height={200} draggable={false} />
    <span className="pointer-events-none absolute inset-0 overflow-hidden">
      {motionAllowed && <img
        className={`absolute top-0 left-0 h-[3000%] w-full max-w-none ${idleActive ? "motion-safe:animate-bonyo-frames motion-reduce:invisible" : "invisible"} ${visible ? "" : "[--bonyo-idle-play-state:paused]"}`}
        src="/bonyo-idle-frames.webp" width={158} height={6000} alt="" draggable={false}
        onLoad={() => setIdleLoaded(true)} />}
      {coinLoaded !== undefined && <img
        className={`absolute top-0 left-0 h-[2800%] w-full max-w-none ${coinActive ? "motion-safe:animate-bonyo-coin-frames motion-reduce:invisible" : "invisible"}`}
        src="/bonyo-coin-flip-frames.webp" width={158} height={5600} alt="" draggable={false}
        onLoad={() => setCoinLoaded(true)}
        onError={() => {
          setCoinLoaded(undefined);
          timer.current?.finish();
        }}
        onAnimationEnd={() => { if (coinActive) timer.current?.finish(); }} />}
    </span>
    <span className={`pointer-events-none absolute inset-0 ${coinActive ? "motion-safe:animate-bonyo-coin-canopy" : ""}`}>
      {children}
    </span>
  </span>;
}
