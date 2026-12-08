"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { startPromoRotation } from "./promo-rotation.ts";

export function PromoCarousel({ slides }: { slides: { label: string; card: ReactNode }[] }) {
  const region = useRef<HTMLElement>(null);
  const rotation = useRef<ReturnType<typeof startPromoRotation>>(null);
  const [selected, setSelected] = useState(0);
  const [ready, setReady] = useState(false);
  const count = slides.length;
  const active = selected % count;

  useEffect(() => {
    const timer = startPromoRotation(() => setSelected(index => (index + 1) % count));
    rotation.current = timer;
    if (region.current?.matches(":hover")) timer.pause("hover");
    if (region.current?.matches(":focus-within")) timer.pause("focus");
    setReady(true);
    return () => {
      timer.dispose();
      rotation.current = null;
    };
  }, [count]);

  return <section ref={region} aria-label="Lobby promos" className="flex min-w-0 flex-col justify-center"
    onMouseEnter={() => rotation.current?.pause("hover")}
    onMouseLeave={() => rotation.current?.resume("hover")}
    onFocus={() => rotation.current?.pause("focus")}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) rotation.current?.resume("focus");
    }}>
    <div className="grid min-w-0">
      {slides.map(({ card }, index) => <div key={index} inert={active !== index}
        className={`col-start-1 row-start-1 grid min-w-0 motion-safe:transition-opacity ${active === index ? "opacity-100" : "invisible opacity-0"}`}>
        {card}
      </div>)}
    </div>
    <div className={`justify-center ${ready ? "flex" : "hidden"}`} aria-label="Choose a promo" role="group">
      {slides.map(({ label }, index) => <button key={index} type="button" aria-current={active === index}
        aria-label={`Slide ${index + 1}: ${label}`} onClick={() => setSelected(index)}
        className="grid h-10 w-8 cursor-pointer place-items-center appearance-none rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-hype">
        <span aria-hidden="true" className={`size-2.5 rounded-full border border-text-3 ${active === index ? "bg-text" : ""}`} />
      </button>)}
    </div>
  </section>;
}
