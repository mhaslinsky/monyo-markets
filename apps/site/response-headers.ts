export const securityHeaders = {
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000",
  "Referrer-Policy": "same-origin",
};

export const privateCacheHeaders = {
  "Cache-Control": "private, no-store",
};

export const callbackSecurityHeaders = { "Referrer-Policy": "no-referrer" };
