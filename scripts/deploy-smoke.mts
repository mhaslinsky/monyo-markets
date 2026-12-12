import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { bonyoFallback } from "../packages/site-server/src/bonyo-chat-shared.ts";
import type { Command, Log, Stack } from "./deploy.mts";

function check(log: Log, label: string, value: string, expected: string) {
  log(`${label}: ${value}`);
  if (value !== expected) throw new Error(`${label} check failed (expected ${expected}).`);
}

async function ready(command: Command, container: string, marker: string, seconds: number,
  wait: (ms: number) => Promise<unknown>, log: Log) {
  for (let attempt = 0; attempt < seconds; attempt++) {
    if (command("docker", ["logs", "--tail", "100", container]).includes(marker)) {
      log(marker);
      return;
    }
    if (attempt + 1 < seconds) await wait(1000);
  }
  throw new Error(`Startup check failed for ${container}.`);
}

const curlImage = "curlimages/curl:latest";
const publicAction = ["-H", "Content-Type: application/json", "-d", "{}"];
const codeOnly = ["-o", "/dev/null", "-w", "%{http_code}"];
const headersOnly = ["-o", "/dev/null", "-D", "-"];
const devAccessLogin =
  "https://haslinsky.cloudflareaccess.com/cdn-cgi/access/login/monyo-markets-dev.haslinsky.net";
const publicCurl = ["-sS", "--max-time", "10"];
const securityHeaders = ["content-security-policy", "x-content-type-options", "strict-transport-security",
  "referrer-policy", "cache-control"];

function checkAccessRedirect(command: Command, url: URL, args: string[], label: string, log: Log) {
  const response = command("curl", [
    ...publicCurl, "-o", "/dev/null", "-w", "%{http_code}\n%header{location}",
    ...args, url.href,
  ]);
  const [status, location] = response.split("\n", 2);
  log(`${label}: ${/^\d{3}$/.test(status) ? status : "missing"}`);
  if (status !== "302" || !location?.startsWith(devAccessLogin)) {
    throw new Error(`${label} check failed (expected 302 to the dev Cloudflare Access login).`);
  }
}

function checkPublicHealth(command: Command, stack: Stack, origin: URL, log: Log) {
  const url = new URL("/healthz", origin);
  const label = "public healthz (Next via tunnel)";
  if (stack.dev) {
    checkAccessRedirect(command, url, [], label, log);
    return;
  }
  check(log, label, command("curl", [...publicCurl, ...codeOnly, url.href]), "200");
}

function networks(command: Command, name: string) {
  return command("docker", ["container", "inspect", "--format",
    "{{range $name, $network := .NetworkSettings.Networks}}{{println $name}}{{end}}", name]).split(/\s+/).sort();
}

function checkNetworks(command: Command, stack: Stack, log: Log) {
  const reported = command("docker", ["ps", "--filter", `name=^/${stack.bot}$`, "--filter", `name=^/${stack.site}$`,
    "--format", "{{.Names}} {{.Image}} {{.Status}} ports=[{{.Ports}}] nets={{.Networks}}"]);
  if (reported) log(reported);
  for (const [kind, name, expected] of [
    ["bot", stack.bot, [stack.egressNet, stack.actionNet]],
    ["next", stack.site, [stack.siteNet, stack.actionNet]],
  ] as const) {
    check(log, `${kind} networks`, networks(command, name).join(" "), [...expected].sort().join(" "));
    const ports = command("docker", ["port", name]);
    check(log, `${kind} published ports`, `[${ports}]`, "[]");
  }
  for (const [label, network, expected] of [
    ["site-net members", stack.siteNet, stack.dev ? [stack.site] : [stack.site, "monyo-cloudflared"]],
    ["action-net members", stack.actionNet, [stack.bot, stack.site]],
  ] as const) {
    const members = command("docker", ["network", "inspect", "--format", "{{range .Containers}}{{println .Name}}{{end}}", network])
      .split(/\s+/).sort();
    log(`${label}: ${members.join(" ")}`);
    if (expected.some(name => !members.includes(name)) || (network === stack.actionNet && members.length !== expected.length)) {
      throw new Error(`${label} check failed.`);
    }
  }
  if (!stack.dev) {
    const tunnelNets = networks(command, "monyo-cloudflared");
    log(`cloudflared nets: ${tunnelNets.join(" ")}`);
    const siteNets = [stack.siteNet, "monyo-dev-site-net"];
    if (!tunnelNets.includes(stack.siteNet) || tunnelNets.some(net => !siteNets.includes(net))) {
      throw new Error(`cloudflared nets check failed (expected ${stack.siteNet}, optionally monyo-dev-site-net).`);
    }
  }
}

function checkAction(command: Command, stack: Stack, botImage: string, origin: URL, log: Log) {
  const checkUnsigned = `
    const response = await fetch(process.argv[1], {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      signal: AbortSignal.timeout(3000),
    });
    console.log(response.status);
    if (response.status !== 401 || (await response.json()).text !== "Invalid signature.") process.exitCode = 1;
  `;
  check(log, "site->bot unsigned", command("docker", ["exec", stack.site, "node", "--input-type=module",
    "--eval", checkUnsigned, `http://${stack.bot}:8081/action`]), "401");
  const address = (network: string) => {
    const ip = command("docker", ["container", "inspect", "--format",
      `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`, stack.bot]);
    if (!isIPv4(ip)) throw new Error("Could not read bot network address.");
    return `http://${ip}:8081/action`;
  };
  const actionUrl = address(stack.actionNet);
  const egressUrl = address(stack.egressNet);
  const checkBlocked = `
    for (const url of process.argv.slice(1)) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
        console.log("REACHED", response.status);
        process.exitCode = 1;
      } catch (error) {
        if (error.name !== "TimeoutError" &&
            !["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT"].includes(error.cause?.code)) throw error;
        console.log("blocked");
      }
    }
  `;
  for (const network of ["bridge", stack.siteNet, stack.egressNet]) {
    const urls = network === stack.egressNet ? [actionUrl, egressUrl] : [actionUrl];
    const result = command("docker", ["run", "--rm", "--network", network, "--entrypoint", "node",
      botImage, "--input-type=module", "--eval", checkBlocked, ...urls], { allowExit: [1] });
    check(log, network, result.split("\n").join(" "), urls.map(() => "blocked").join(" "));
  }
  const hostResult = command("curl", ["-sS", "--noproxy", "*", "--max-time", "3", ...codeOnly,
    ...publicAction, actionUrl], { allowExit: [7, 28] });
  check(log, "host->bot", hostResult, "000");
  checkTunnelRefusal(command, stack, origin, "/action", publicAction, ["401", "404"], log);
  checkTunnelRefusal(command, stack, origin, "/probe/balance", ["-d", "csrf=invalid"], ["401"], log);
}

function checkTunnelRefusal(command: Command, stack: Stack, origin: URL, path: string, post: string[], allowed: string[], log: Log) {
  const url = new URL(path, origin);
  const label = `tunnel ${path}`;
  if (stack.dev) {
    checkAccessRedirect(command, url, post, label, log);
    return;
  }
  const response = command("curl", [...publicCurl, "--suppress-connect-headers", "--include",
    "-w", "\n%{http_code}", ...post, url.href]);
  const statusStart = response.lastIndexOf("\n");
  const status = response.slice(statusStart + 1);
  const [headers, ...body] = response.slice(0, statusStart).split(/\r?\n\r?\n/);
  const headerStatus = /^HTTP\/\S+ (\d{3})\b/.exec(headers)?.[1];
  const content = body.join("\n\n");
  log(`${label}: ${/^\d{3}$/.test(status) ? status : "missing"}`);
  if (!body.length || status !== headerStatus || !allowed.includes(status) ||
      !/^content-security-policy:[ \t]*\S/im.test(headers) ||
      /^content-type:[ \t]*application\/(?:json|[^;\s]+\+json)\b/im.test(headers) ||
      /^\s*(?:\{|\[)/.test(content)) {
    throw new Error(`${label} check failed.`);
  }
}

export async function runSmokes(command: Command, stack: Stack, botImage: string, origin: URL, log: Log,
  wait: (ms: number) => Promise<unknown>) {
  await ready(command, stack.bot, stack.dev ? "Slack off: messages go to the outbox" : "Bolt connected in Socket Mode", 30, wait, log);
  await ready(command, stack.site, "Ready", 20, wait, log);
  log("--- checks");
  const siteCurl = (path: string, args: string[] = [], headers = false) =>
    command("docker", ["run", "--rm", "--network", stack.siteNet, curlImage, "-sS", "--max-time", "10",
      ...(headers ? headersOnly : codeOnly), ...args, `http://${stack.siteAlias}:8080${path}`]);
  const host = ["-H", `Host: ${origin.host}`];
  check(log, "next healthz", siteCurl("/healthz"), "200");
  check(log, "next signed-out document /", siteCurl("/", [...host, "-H", "Sec-Fetch-Mode: navigate",
    "-H", "Sec-Fetch-Dest: document", "-H", "Accept: text/html"]), "200");
  check(log, "next signed-out background /", siteCurl("/", [...host, "-H", "Sec-Fetch-Mode: cors"]), "401");
  check(log, "next favicon", siteCurl("/favicon.ico", host), "200");
  check(log, "next wrong host /", siteCurl("/", ["-H", "Host: other.example"]), "400");
  const headers = siteCurl("/", host, true);
  const present = securityHeaders.filter(header => new RegExp(`^${header}:\\s+\\S`, "im").test(headers));
  check(log, "next security headers on /", String(present.length), String(securityHeaders.length));
  checkNetworks(command, stack, log);
  const user = command("docker", ["exec", stack.site, "id", "-un"]);
  const version = command("docker", ["exec", stack.site, "node", "-v"]);
  log(`next user: ${user} node ${version}`);
  if (user !== "node" || !/^v\d+\.\d+\.\d+$/.test(version)) throw new Error("next user or Node version check failed.");
  checkPublicHealth(command, stack, origin, log);
  checkAction(command, stack, botImage, origin, log);

  log("=== smokes");
  const input = readFileSync(new URL("./deploy-site-smoke.mts", import.meta.url), "utf8");
  const output = command("docker", ["exec", "-i", stack.site, "node", "--input-type=module-typescript", "-",
    stack.dev ? "dev" : "live", bonyoFallback], { input, onFailure: log });
  if (output) log(output);
  if (output.split("\n").at(-1) !== "final smoke exit=0") throw new Error("Signed-in site smoke did not complete.");
}
