import Link from "next/link.js";

export default function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
      <Link href="/">Home</Link>
    </main>
  );
}
