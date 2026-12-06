import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get } from "node:http";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { parse } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";

const root = join(import.meta.dirname, "../..");
const site = join(root, "apps/site");
const host = "127.0.0.1";
const timeout = 120_000;
const headers = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000",
  "referrer-policy": "same-origin",
};

function checkHtml(path: string, node: DefaultTreeAdapterTypes.Node) {
  if ("tagName" in node) {
    assert.notEqual(node.tagName, "style", `${path}: inline <style>`);
    if (node.tagName === "script") assert.ok(node.attrs.some(attr => attr.name === "src" && attr.value), `${path}: inline <script>`);
    for (const attr of node.attrs) assert.doesNotMatch(attr.name, /^(style$|on)/i, `${path}: inline ${attr.name} on <${node.tagName}>`);
  }
  if ("content" in node) checkHtml(path, node.content);
  if ("childNodes" in node) for (const child of node.childNodes) checkHtml(path, child);
}

test("standalone Next site serves CSP-safe streams, errors and endpoints without Server Actions", { timeout }, async context => {
  const home = mkdtempSync(join(tmpdir(), "monyo-next-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, NEXT_TELEMETRY_DISABLED: "1" };
  const build = spawnSync(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "build"], {
    cwd: site, env: { ...env, PATH: process.env.PATH, MONYO_SITE_TEST_BUILD: "1" }, encoding: "utf8", timeout,
  });
  assert.equal(build.status, 0, build.error?.message ?? build.stdout + build.stderr);
  context.diagnostic(build.stdout.trim());
  const standalone = join(site, ".next/standalone/apps/site");
  const manifest = JSON.parse(readFileSync(join(standalone, ".next/server/server-reference-manifest.json"), "utf8"));
  assert.deepEqual(manifest.node, {});
  assert.deepEqual(manifest.edge, {});
  cpSync(join(site, ".next/static"), join(standalone, ".next/static"), { recursive: true });
  cpSync(join(site, "public"), join(standalone, "public"), { recursive: true });

  const reservation = createServer().listen(0, host);
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const server = spawn(process.execPath, [join(standalone, "server.js")], {
    cwd: standalone, env: { ...env, HOSTNAME: host, PORT: String(address.port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(server, "close");
  context.after(async () => { server.kill("SIGKILL"); await closed; });
  let stderr = "";
  server.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const output = createInterface({ input: server.stdout });
  let ready = false;
  for await (const line of output) {
    if (line.includes("Ready in")) { ready = true; break; }
  }
  server.stdout.resume();
  assert.ok(ready, stderr);

  const routes: {
    path: string; status: number; type?: RegExp; expected?: string | RegExp;
    location?: string | null; cache?: string; raw?: boolean; frameworkRedirect?: boolean; headers?: Record<string, string>;
  }[] = [
    { path: "/", status: 200, type: /^text\/html/, expected: /<link rel="stylesheet" href="\/site\.css"\/>[\s\S]*<p>Loading markets…<\/p>[\s\S]*<p>Markets are coming soon\.<\/p><\/main><\/div><\/div><template data-rci/ },
    { path: "/site.css", status: 200, type: /^text\/css/, expected: readFileSync(join(site, "public/site.css"), "utf8") },
    { path: "/missing-page", status: 404, type: /^text\/html/, expected: /<h1>Page not found<\/h1>/ },
    { path: "/healthz", status: 200, type: /^text\/plain/, expected: "ok" },
    { path: "/robots.txt", status: 200, type: /^text\/plain/, expected: "User-agent: *\nDisallow: /\n" },
    { path: "/", status: 200, type: /^text\/x-component/, expected: /Markets are coming soon\./, headers: { RSC: "1" } },
    { path: "/stream-error", status: 200, type: /^text\/html/, expected: /<p>Stream error fixture<\/p>[\s\S]*<template data-rxi/ },
    { path: "/server-error", status: 500 },
    { path: "/healthz/?probe=1", status: 308, location: "/healthz?probe=1" },
    { path: "/healthz/?probe=1", status: 308, location: "/healthz?probe=1", raw: true, headers: { Host: "untrusted.example", "X-Forwarded-Proto": "https" } },
    { path: "/healthz/?probe=one%20two&mark=~", status: 308, location: "/healthz?probe=one%20two&mark=~" },
    { path: "//evil.com/", status: 308, location: "/evil.com/", frameworkRedirect: true },
    { path: "/\\evil.com/", status: 308, location: "/evil.com/", frameworkRedirect: true },
    { path: "/healthz///?probe=1", status: 308, location: "/healthz/?probe=1", frameworkRedirect: true },
    { path: "/%2Fevil.com/", status: 400, location: null, raw: true },
    { path: "/%5Cevil.com/", status: 400, location: null, raw: true },
    { path: "/%09/evil.example/", status: 400, location: null, raw: true },
    { path: "/%0A/evil.example/", status: 400, location: null, raw: true },
    { path: "/%20/evil.example/", status: 400, location: null, raw: true },
    { path: "/a%5Cb/", status: 400, location: null, raw: true },
    { path: "/caf%C3%A9/", status: 308, location: "/caf%C3%A9", raw: true },
    { path: "/trailing-slash", status: 404, location: null, cache: "private, no-store", headers: { "x-monyo-trailing-slash-location": "/healthz" } },
    { path: "/500", status: 500, type: /^text\/html/, expected: /<h1>Something went wrong<\/h1>/ },
    { path: "/_global-error", status: 500, type: /^text\/html/, expected: /<h1>Something went wrong<\/h1>/ },
  ];
  for (const { path, status, type, expected, location, raw, frameworkRedirect, cache, headers: requestHeaders } of routes) {
    let response: Response;
    if (raw || frameworkRedirect) {
      const request = get({ host, port: address.port, path, headers: requestHeaders, signal: context.signal });
      const [incoming] = await once(request, "response") as [IncomingMessage];
      response = new Response(await text(incoming), {
        status: incoming.statusCode,
        headers: Object.entries(incoming.headers).map(([key, value]): [string, string] => [key, String(value)]),
      });
      context.diagnostic(`${JSON.stringify(path)} ${response.status} Location=${JSON.stringify(response.headers.get("location"))}`);
    } else {
      response = await fetch(`http://${host}:${address.port}${path}`, {
        headers: requestHeaders, redirect: requestHeaders?.RSC === "1" ? "follow" : "manual", signal: context.signal,
      });
    }
    const body = await response.text();
    assert.equal(response.status, status, path);
    if (!frameworkRedirect) {
      for (const [header, value] of Object.entries(headers)) assert.equal(response.headers.get(header), value, `${path}: ${header}`);
      const expectedCache = cache ?? (status === 404 ? "private, no-cache, no-store, max-age=0, must-revalidate" : "private, no-store");
      assert.equal(response.headers.get("cache-control"), expectedCache, `${path}: Cache-Control`);
    }
    if (location !== undefined) assert.equal(response.headers.get("location"), location, path);
    const contentType = response.headers.get("content-type") ?? "";
    if (type) assert.match(contentType, type, path);
    if (contentType.startsWith("text/html")) checkHtml(path, parse(body));
    if (typeof expected === "string") assert.equal(body, expected, path);
    if (expected instanceof RegExp) assert.ok(expected.test(body), `${path}: expected ${expected}`);
  }
});
