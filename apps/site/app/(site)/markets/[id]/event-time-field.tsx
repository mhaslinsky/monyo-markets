"use client";

import { useRef } from "react";

const eastern = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function EventTimeField({ fieldClass, buttonClass }: { fieldClass: string; buttonClass: string }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="flex w-full items-end gap-2">
    <label className="grid min-w-0 flex-1 gap-1 text-sm">It happened at (ET)
      <input ref={input} type="datetime-local" name="eventAt" step={60} required className={fieldClass} />
    </label>
    <button type="button" className={buttonClass} onClick={() => {
      if (input.current) input.current.value = eastern.format(Date.now()).replace(" ", "T");
    }}>Now</button>
  </div>;
}
