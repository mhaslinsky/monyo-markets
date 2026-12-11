import { siteConfig } from "../../packages/site-server/src/config.ts";

export function readSiteConfig(env = process.env) {
  return { ...siteConfig(env), vapidPublicKey: env.VAPID_PUBLIC_KEY?.trim() };
}
