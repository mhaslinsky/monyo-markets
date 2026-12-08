import { appName } from "../../pwa.ts";

export function GET() {
  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Offline | ${appName}</title>
</head>
<body>
  <main>
    <h1>You're offline</h1>
    <p>Reconnect to load Monyo Markets.</p>
    <a href="/">Back to markets</a>
  </main>
</body>
</html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
