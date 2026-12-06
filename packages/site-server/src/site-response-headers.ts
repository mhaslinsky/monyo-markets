export const legacySiteHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Robots-Tag": "noindex",
  "Referrer-Policy": "same-origin",
} as const;
