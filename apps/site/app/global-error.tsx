"use client";

import PageError from "./error";

export default function GlobalError() {
  return (
    <html lang="en">
      <head><title>Something went wrong</title></head>
      <body><PageError /></body>
    </html>
  );
}
