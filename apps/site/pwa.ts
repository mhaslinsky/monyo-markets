export const manifestPath = "/manifest.webmanifest";
export const registrationPath = "/pwa-register.js";
export const workerPath = "/sw.js";
export const offlinePath = "/offline.html";
export const touchIconPath = "/pwa/apple-touch-icon.png";
export const appName = "Monyo Markets";
export const shortName = "Monyo";
export const appColor = "#eef1f7";

export const appIcons = [
  { src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png" },
  { src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png" },
  { src: "/pwa/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
] as const;
export const installPromptEvent = "monyo-install-prompt";
