import { createHmac, timingSafeEqual } from "node:crypto";

export function cookie(name: string, value: string, seconds: number, path = "/") {
  return `${name}=${value}; Max-Age=${seconds}; Path=${path}; Secure; HttpOnly; SameSite=Lax`;
}

export function signedCookies(secret: string, now: () => number) {
  function mac(purpose: string, payload: string) {
    return createHmac("sha256", secret).update(purpose).update(":").update(payload).digest();
  }

  function sign(purpose: string, data: object, seconds: number, path?: string) {
    const payload = Buffer.from(JSON.stringify({ ...data, issuedAt: now() })).toString("base64url");
    return cookie(purpose, `${payload}.${mac(purpose, payload).toString("base64url")}`, seconds, path);
  }

  function verify(purpose: string, value: string | undefined, seconds: number): Record<string, unknown> | undefined {
    const match = /^([\w-]+)\.([\w-]+)$/.exec(value ?? "");
    if (!match) return;
    const [, payload, signature] = match;
    const expected = mac(purpose, payload);
    const provided = Buffer.from(signature, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected) ||
        provided.toString("base64url") !== signature) return;
    try {
      const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (!Number.isSafeInteger(data?.issuedAt)) return;
      const age = now() - data.issuedAt;
      if (age < 0 || age >= seconds * 1000) return;
      return data;
    } catch {
      return undefined;
    }
  }

  return { sign, verify, clear: (purpose: string, path?: string) => cookie(purpose, "", 0, path) };
}
