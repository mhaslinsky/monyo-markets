import { Buffer } from "node:buffer";

export type ResultPushKeys = { p256dh: string; auth: string };
export type ResultPushSubscription = { endpoint: string; keys: ResultPushKeys };
export type SetResultPush = { kind: "setResultPush" } & (
  { endpoint: string; keys: ResultPushKeys | null } | { endpoint: null; keys: null }
);

export const resultPushDeviceLimit = 6;

export function isResultPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1024) return false;
  const url = URL.parse(value);
  if (!url || url.href !== value || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return false;
  const { hostname, pathname } = url;
  return (hostname === "fcm.googleapis.com" || hostname === "jmt17.google.com")
      && (pathname.startsWith("/fcm/send/") || pathname.startsWith("/wp/"))
    || hostname === "updates.push.services.mozilla.com" && pathname.startsWith("/wpush/")
    || hostname === "web.push.apple.com"
    || hostname.endsWith(".notify.windows.com");
}

function isBase64Key(value: unknown, length: number, prefix?: number): value is string {
  if (typeof value !== "string" || value.length !== Math.ceil(length * 4 / 3)) return false;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === length && (prefix === undefined || bytes[0] === prefix) && bytes.toString("base64url") === value;
}

export function isPushPublicKey(value: unknown): value is string {
  return isBase64Key(value, 65, 4);
}

export function isResultPushKeys(value: unknown): value is ResultPushKeys {
  if (!value || typeof value !== "object" || !("p256dh" in value) || !("auth" in value)) return false;
  return Object.keys(value).length === 2 && isPushPublicKey(value.p256dh) && isBase64Key(value.auth, 16);
}

export function isResultPushSubscription(value: unknown): value is ResultPushSubscription {
  return !!value && typeof value === "object" && "endpoint" in value && "keys" in value
    && isResultPushEndpoint(value.endpoint) && isResultPushKeys(value.keys);
}
