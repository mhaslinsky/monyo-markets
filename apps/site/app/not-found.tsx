import Link from "next/link.js";
import { notFoundHome, notFoundTitle } from "./site-route.ts";

export default function NotFound() {
  return (
    <main>
      <h1>{notFoundTitle}</h1>
      <Link href="/">{notFoundHome}</Link>
    </main>
  );
}
