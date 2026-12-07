import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = { title: "Monyo Markets" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><link rel="stylesheet" href="/site.css" /></head>
      <body>{children}</body>
    </html>
  );
}
