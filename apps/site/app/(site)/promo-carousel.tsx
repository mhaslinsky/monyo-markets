"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { startPromoRotation } from "./promo-rotation.ts";

export function PromoCarousel({ slides, stretch }: { slides: { label: string; card: ReactNode }[]; stretch: boolean }) {
  const region = useRef<HTMLElement>(null);
  const rotation = useRef<ReturnType<typeof startPromoRotation>>(null);
  const [selected, setSelected] = useState(0);
  const [ready, setReady] = useState(false);
  const manualPause = useRef(false);
  const [isPaused, setIsPaused] = useState(false);
  const count = slides.length;
  const active = selected % count;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = startPromoRotation(() => setSelected(index => (index + 1) % count), motion, manualPause.current);
    rotation.current = timer;
    if (region.current?.matches(":hover")) timer.pause("hover");
    if (region.current?.matches(":focus-within")) timer.pause("focus");
    setReady(true);
    return () => {
      timer.dispose();
      rotation.current = null;
    };
  }, [count]);

  function toggleRotation() {
    manualPause.current = !manualPause.current;
    rotation.current?.setManualPause(manualPause.current);
    setIsPaused(manualPause.current);
  }

  return <section ref={region} aria-label="Lobby promos" className="flex min-w-0 flex-col justify-center"
    onMouseEnter={() => rotation.current?.pause("hover")}
    onMouseLeave={() => rotation.current?.resume("hover")}
    onFocus={() => rotation.current?.pause("focus")}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) rotation.current?.resume("focus");
    }}>
    <div className={`grid min-w-0 ${stretch ? "wide:flex-1" : ""}`}>
      {slides.map(({ card }, index) => <div key={index} inert={active !== index}
        className={`col-start-1 row-start-1 grid min-w-0 motion-safe:transition-opacity ${active === index ? "opacity-100" : "invisible opacity-0"}`}>
        {card}
      </div>)}
    </div>
    <div className={`shrink-0 items-center justify-center ${ready ? "flex" : "hidden"}`} aria-label="Promo controls" role="group">
      {slides.map(({ label }, index) => <button key={index} type="button" aria-current={active === index}
        aria-label={`Slide ${index + 1}: ${label}`} onClick={() => setSelected(index)}
        className="grid h-10 w-8 cursor-pointer place-items-center appearance-none rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-hype">
        <span aria-hidden="true" className={`size-2.5 rounded-full border border-text-3 ${active === index ? "bg-text" : ""}`} />
      </button>)}
      <button type="button" aria-label={isPaused ? "Play promos" : "Pause promos"} onClick={toggleRotation}
        className="grid size-11 shrink-0 cursor-pointer place-items-center appearance-none rounded-full border-0 bg-transparent p-0 text-text-2 focus-visible:outline-2 focus-visible:outline-hype motion-reduce:hidden">
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 fill-current">
          <path d={isPaused ? "M5 2v12l9-6z" : "M4 3h3v10H4zm5 0h3v10H9z"} />
        </svg>
      </button>
    </div>
  </section>;
}
