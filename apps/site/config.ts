import { siteConfig } from "@monyo-markets/site-server";

export function readSiteConfig(env = process.env) {
  return siteConfig(env);
}
