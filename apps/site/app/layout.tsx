import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { appColor, appName, registrationPath, shortName, touchIconPath } from "../pwa.ts";

export const metadata: Metadata = {
  title: appName,
  appleWebApp: { capable: true, title: shortName },
};

export const viewport: Viewport = { themeColor: appColor };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><link rel="apple-touch-icon" href={touchIconPath} /></head>
      <body>
        {children}
        <script defer src={registrationPath} />
      </body>
    </html>
  );
}
