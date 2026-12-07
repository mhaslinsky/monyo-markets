"use client";

import { useEffect } from "react";

// The panel streams in after the browser's own fragment scroll, so a redirect to #trade can land above it.
export function TradeScroll() {
  useEffect(() => {
    if (window.location.hash === "#trade") document.getElementById("trade")?.scrollIntoView();
  }, []);
  return null;
}
