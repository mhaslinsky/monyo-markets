import { connection } from "next/server";
import { Suspense } from "react";

async function ThrowAfterShell(): Promise<never> {
  await connection();
  throw new Error("Stream error fixture");
}

export default function StreamErrorFixture() {
  return (
    <Suspense fallback={<p>Stream error fixture</p>}>
      <ThrowAfterShell />
    </Suspense>
  );
}
