import { activeTheme } from "@monyo-markets/contract";
import type { SiteTheme } from "@monyo-markets/contract";
import { connection } from "next/server";
import { Suspense } from "react";
import type { ReactNode } from "react";
import styles from "./market-shell.module.css";

function MarketShell({ children, theme }: { children: ReactNode; theme?: SiteTheme }) {
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  return (
    <div className={`p-markets ${styles.shell}`} data-theme={theme?.name}>
      {theme && (
        <div className={`theme-fx theme-fx-${theme.name}`} aria-hidden="true">
          {snow && <span className="snow-layer" />}
        </div>
      )}
      <main>
        <h1>Monyo Markets</h1>
        {children}
      </main>
    </div>
  );
}

async function MarketStatus() {
  await connection();
  return (
    <MarketShell theme={activeTheme(Date.now())}>
      <p>Markets are coming soon.</p>
    </MarketShell>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<MarketShell><p>Loading markets…</p></MarketShell>}>
      <MarketStatus />
    </Suspense>
  );
}
