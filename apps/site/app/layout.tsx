import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { appColor, appName, registrationPath, shortName, touchIconPath } from "../pwa.ts";
import { colorModeSrc } from "./color-mode-script.ts";

export const metadata: Metadata = {
  title: appName,
  appleWebApp: { capable: true, title: shortName },
};

export const viewport: Viewport = { themeColor: appColor };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src={colorModeSrc} />
        <link rel="apple-touch-icon" href={touchIconPath} />
        <link rel="icon" href="/favicon.ico" sizes="48x48" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
      </head>
      <body>
        {children}
        <script defer src={registrationPath} />
      </body>
    </html>
  );
}
