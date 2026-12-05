import { connection } from "next/server";
import { Suspense } from "react";

async function MarketStatus() {
  await connection();
  return <p>Markets are coming soon.</p>;
}

export default function HomePage() {
  return (
    <main>
      <h1>Monyo Markets</h1>
      <Suspense fallback={<p>Loading markets…</p>}>
        <MarketStatus />
      </Suspense>
    </main>
  );
}
