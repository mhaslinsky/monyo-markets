"use client";

import { useRouter } from "next/navigation.js";
import { useEffect, useRef } from "react";

// Back restores a hidden /me without asking the server; refreshing on show lets the proxy
// send a signed-out viewer to sign-in instead of showing cached positions.
export function RefreshOnShow() {
  const router = useRouter();
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) router.refresh();
    mounted.current = true;
  }, [router]);
  return null;
}
