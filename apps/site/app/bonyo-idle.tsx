"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createBonyoIdleTimer } from "./bonyo-idle-timer.ts";

export function BonyoIdle({ children }: { children: ReactNode }) {
  const [playing, setPlaying] = useState(false);
  const [requested, setRequested] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<ReturnType<typeof createBonyoIdleTimer> | null>(null);
  const active = playing && loaded;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const idle = createBonyoIdleTimer(next => {
      if (next) setRequested(true);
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

  return <span className="group/bonyo-idle absolute inset-0" data-playing={active ? "" : undefined}>
    <img className="absolute inset-0 size-full motion-safe:group-data-playing/bonyo-idle:invisible" src="/bonyo-idle-still.webp"
      alt="" width={158} height={200} draggable={false} />
    {requested && <span className="pointer-events-none absolute inset-0 overflow-hidden">
      <img className={`absolute top-0 left-0 h-[3000%] w-full max-w-none ${active ? "motion-safe:animate-bonyo-frames motion-reduce:invisible" : "invisible"}`}
        src="/bonyo-idle-frames.webp" width={158} height={6000} alt="" draggable={false}
        onLoad={() => setLoaded(true)} onError={() => { setRequested(false); timer.current?.finish(); }}
        onAnimationEnd={() => timer.current?.finish()} />
    </span>}
    {children}
  </span>;
}
