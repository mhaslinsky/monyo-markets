"use client";

import Link from "next/link.js";

export default function PageError() {
  return (
    <main>
      <h1>Something went wrong</h1>
      <Link href="/">Home</Link>
      <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>
    </main>
  );
}
