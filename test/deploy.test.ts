import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { actionConfig } from "../apps/bot/src/actions/index.ts";
import { bonyoFallback } from "../packages/site-server/src/bonyo-chat-shared.ts";
import { stateForDev } from "../scripts/deploy-refresh-state.mts";
import { hasOddsChart, isChatAnswer } from "../scripts/deploy-site-smoke.mts";
import { deploy, parseArgs } from "../scripts/deploy.mts";
import type { Runner } from "../scripts/deploy.mts";

const sha = "a".repeat(40);
const safeSecret = "fixture".repeat(5);
const output = (stdout: string) => ({ status: 0, stdout });
const accessRedirect = "302\nhttps://haslinsky.cloudflareaccess.com/cdn-cgi/access/login/monyo-markets-dev.haslinsky.net?kid=fixture";

function fixture(context: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "test-deploy-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const marker = join(home, "dev-deployed-sha");
  const botEnv = join(home, ".env.dev");
  writeFileSync(botEnv, `SLACK_MODE=off\nACTION_SECRET=${safeSecret}\n`);
  writeFileSync(join(home, ".env.site.dev"), `SITE_ORIGIN=https://fixture.example\nACTION_SECRET=${safeSecret}\n`);
  return { home, marker, botEnv, log: () => {} };
}

function fakeDev({ liveChanged = false, signedIn = true, smokeExit = 0,
  publicHealth = accessRedirect, publicAction = accessRedirect, publicProbe = accessRedirect } = {}) {
  const calls: string[][] = [];
  let snapshots = 0;
  const runner: Runner = (tool, args) => {
    calls.push([tool, ...args]);
    const [verb, subject, third] = args;
    if (tool === "git") {
      if (verb === "ls-remote") return output(`${sha}\trefs/heads/main`);
      if (verb === "remote") return output("https://fixture.example/repo");
      if (verb === "rev-parse") return output(sha);
      if (verb === "clone" || verb === "checkout") return output("");
    }
    if (tool === "curl") {
      if (args.includes("--noproxy")) return { status: 7, stdout: "000" };
      if (args.at(-1)?.endsWith("/action")) return output(publicAction);
      if (args.at(-1)?.endsWith("/probe/balance")) return output(publicProbe);
      return output(publicHealth);
    }
    if (verb === "container" && subject === "inspect") {
      const name = args.at(-1);
      if (name === "monyo-cloudflared") {
        snapshots++;
        return output(`${liveChanged && snapshots > 1 ? "changed" : "bot"} start\nsite start\ntunnel start`);
      }
      if (args.some(arg => arg.includes("IPAddress"))) {
        return output(args.some(arg => arg.includes("egress")) ? "172.23.0.2" : "172.24.0.2");
      }
      return output(name === "monyo-dev-bot" ? "monyo-dev-action-net\nmonyo-dev-bot-egress" :
        "monyo-dev-action-net\nmonyo-dev-site-net");
    }
    if (verb === "network") {
      if (subject === "ls") return output("");
      if (subject === "inspect") {
        if (args.some(arg => arg.includes(".IPAM.Config"))) return output("172.24.0.0/16");
        if (args.some(arg => arg.includes(".Containers"))) {
          return output(args.includes("monyo-dev-action-net") ? "monyo-dev-bot\nmonyo-dev-next" : "monyo-dev-next");
        }
        return output(args.at(-1) === "monyo-dev-action-net" ? "true" : "false");
      }
      if (subject === "connect" || subject === "create") return output("");
    }
    if (verb === "logs") return output(args.at(-1) === "monyo-dev-bot" ? "Slack off: messages go to the outbox" : "Ready");
    if (verb === "exec") {
      if (subject === "-i") return { status: smokeExit, stdout: `final smoke exit=${signedIn ? 0 : 1}` };
      if (third === "id") return output("node");
      return output(args.includes("-v") ? "v24.19.0" : "401");
    }
    if (verb === "run") {
      if (args.includes("curlimages/curl:latest")) {
        if (args.includes("-D")) return output(["content-security-policy", "x-content-type-options",
          "strict-transport-security", "referrer-policy", "cache-control"].map(header => `${header}: value`).join("\n"));
        return output(args.includes("Host: other.example") ? "400" : args.includes("Sec-Fetch-Mode: cors") ? "401" : "200");
      }
      if (args.includes("monyo-dev-bot-egress")) return output("blocked\nblocked");
      return output(args.includes("none") ? "" : "blocked");
    }
    if (["build", "volume", "create", "start", "ps", "port"].includes(verb)) return output("");
    throw new Error(`Unexpected command: ${tool} ${args.join(" ")}`);
  };
  return { runner, calls };
}

test("deploy parses each mode and rejects conflicting or malformed flags", () => {
  assert.deepEqual(parseArgs(["dev", "--ref", "abcdef0", "--if-changed", "--refresh-state"]),
    { mode: "dev", ref: "abcdef0", ifChanged: true, refreshState: true });
  assert.deepEqual(parseArgs(["live", "--tag", "v2026.12.11.1"]), { mode: "live", tag: "v2026.12.11.1" });
  for (const args of [[], ["dev", "--ref"], ["dev", "--ref", "main"], ["dev", "--if-changed", "--if-changed"],
    ["dev", "--tag", "v2026.12.11"], ["live", "--tag"], ["live", "--tag", "v2026.12.11", "--if-changed"]]) {
    assert.throws(() => parseArgs(args));
  }
});

test("dev parses a named branch and rejects invalid branch names", () => {
  assert.deepEqual(parseArgs(["dev", "--branch", "shop/Shop_2-dev"]), { mode: "dev", branch: "shop/Shop_2-dev", ifChanged: false, refreshState: false });
  for (const branch of ["", "--if-changed", "shop//dev", "shop dev", "dev*", "dev\n"]) assert.throws(() => parseArgs(["dev", "--branch", branch]), /--branch requires/);
});

test("live rejects a SHA and an unknown tag before Docker", async context => {
  const { home, log } = fixture(context);
  const calls: string[][] = [];
  const runner: Runner = (tool, args) => { calls.push([tool, ...args]); return output(""); };
  await assert.rejects(deploy(["live", "--tag", sha], { runner, home, log }), /requires a .* release tag/);
  assert.deepEqual(calls, []);
  await assert.rejects(deploy(["live", "--tag", "v0000.00.00"], { runner, home, log }), /not found on origin/);
  assert.deepEqual(calls, [["git", "ls-remote", "--tags", "origin", "refs/tags/v0000.00.00", "refs/tags/v0000.00.00^{}"]]);
});

test("dev --if-changed accepts the Access redirect and records the deployment before skipping Docker", async context => {
  const config = fixture(context);
  const { runner, calls } = fakeDev();
  writeFileSync(config.marker, "malformed\n");
  await deploy(["dev", "--if-changed"], { ...config, runner });
  assert.equal(readFileSync(config.marker, "utf8"), `${sha}\n`);
  assert.equal(calls.filter(([tool, verb]) => tool === "docker" && verb === "build").length, 2);
  assert.ok(!calls.some(call => call.includes("monyo-smoke-data:/live:ro")));
  calls.length = 0;
  await deploy(["dev", "--if-changed"], { ...config, runner });
  assert.deepEqual(calls, [["git", "ls-remote", "--heads", "origin", "refs/heads/main"]]);
  calls.length = 0;
  await deploy(["dev", "--if-changed", "--refresh-state"], { ...config, runner });
  const copies = calls.filter(call => call.includes("monyo-smoke-data:/live:ro"));
  assert.equal(copies.length, 1);
  assert.ok(copies[0].includes("monyo-dev-data:/data"));
  assert.equal(readFileSync(config.marker, "utf8"), `${sha}\n`);
});

test("dev refuses empty, missing, enabled, or duplicate SLACK_MODE before Docker", async context => {
  const config = fixture(context);
  const { runner, calls } = fakeDev();
  for (const entry of ["", "SLACK_MODE", "SLACK_MODE=on", "SLACK_MODE=off\nSLACK_MODE=on"]) {
    writeFileSync(config.botEnv, entry);
    await assert.rejects(deploy(["dev"], { ...config, runner }), /must set SLACK_MODE=off exactly once/);
  }
  assert.ok(calls.every(([tool]) => tool === "git"));
});

for (const publicHealth of ["200", "502"]) {
  test(`dev rejects public healthz HTTP ${publicHealth}`, async context => {
    const config = fixture(context);
    await assert.rejects(deploy(["dev"], { ...config, runner: fakeDev({ publicHealth }).runner }), /public healthz .* check failed/);
    assert.ok(!existsSync(config.marker));
  });
}

test("dev records no revision if a deployment check fails", async context => {
  const config = fixture(context);
  for (const [flags, failure] of [[{ liveChanged: true }, /Live containers changed/],
    [{ signedIn: false }, /Signed-in site smoke/], [{ smokeExit: 1 }, /docker exec failed/],
    [{ publicAction: "302\nhttps://other.example/login" }, /tunnel \/action check failed/],
    [{ publicProbe: "200" }, /tunnel \/probe\/balance check failed/]] as const) {
    const { runner, calls } = fakeDev(flags);
    await assert.rejects(deploy(["dev"], { ...config, runner }), failure);
    assert.ok(!existsSync(config.marker));
    assert.equal(calls.filter(call => call.includes("monyo-cloudflared")).length, 2);
  }
});

test("the chat smoke rejects the model error reply", () => {
  assert.ok(!isChatAnswer(bonyoFallback, bonyoFallback));
  assert.ok(isChatAnswer("Open the market and choose Sell.", bonyoFallback));
});

test("the market smoke requires the chart heading even when the ticker shows odds", () => {
  assert.ok(!hasOddsChart('<header><span>Current odds: 30%</span></header>'));
  assert.ok(hasOddsChart('<section><h2 class="title">Odds history</h2></section>'));
});

test("dev reclaims leftover PID content, even when the PID has been reused", async context => {
  const config = fixture(context);
  const lock = join(config.home, "deploy.lock");
  mkdirSync(lock);
  const owner = join(lock, "pid");
  writeFileSync(config.marker, `${sha}\n`);
  const { runner } = fakeDev();
  const lines: string[] = [];
  for (const [previous, suffix] of [[String(process.pid), ` from pid ${process.pid}`], ["invalid", ""]]) {
    writeFileSync(owner, previous);
    await deploy(["dev", "--if-changed"], { ...config, runner, log: line => lines.push(line) });
    assert.ok(lines.includes(`removed stale deploy lock${suffix}`));
    assert.equal(readFileSync(owner, "utf8"), "");
  }
});

test("dev refuses a native lock held by another process", async context => {
  const config = fixture(context);
  const lock = join(config.home, "deploy.lock");
  mkdirSync(lock);
  const hold = 'if (!tryLock(openSync(process.argv[1], "a+"))) process.exit(1); process.stdout.write("locked"); process.stdin.resume();';
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    'import {openSync} from "node:fs"; import {tryLock} from "fs-native-extensions"; ' + hold, join(lock, "pid")]);
  const closed = once(child, "exit");
  context.after(async () => { child.stdin.end(); await closed; });
  assert.equal(await Promise.race([once(child.stdout, "data").then(([data]) => String(data)), closed]), "locked");
  await assert.rejects(deploy(["dev", "--if-changed"], { ...config, runner: fakeDev().runner }), /holds deploy.lock/);
});

test("dev snapshots drop every push subscription and keep result DMs", () => {
  const push = [{ endpoint: "https://device.example" }];
  const players = { U123: { notifications: { resultPush: push, resultDms: true } },
    U456: { notifications: { resultPush: push, resultDms: false } }, U789: {} };
  const interactions = { reset: { actorId: "U123", action: "bankrupt", result: players.U123 } };
  assert.deepEqual(JSON.parse(stateForDev(JSON.stringify({ players, interactions }))), {
    players: { U123: { notifications: { resultDms: true } }, U456: { notifications: { resultDms: false } }, U789: {} },
    interactions: { reset: { actorId: "U123", action: "bankrupt", result: { notifications: { resultDms: true } } } },
  });
});

test("the action listener binds to the configured IPv4 subnet and refuses bad or missing interfaces", () => {
  const env = { ACTION_PORT: "8081", ACTION_SECRET: safeSecret };
  assert.equal(actionConfig({ ...env, ACTION_BIND_SUBNET: "127.0.0.1/32" })?.host, "127.0.0.1");
  assert.equal(actionConfig(env)?.host, undefined);
  assert.throws(() => actionConfig({ ...env, ACTION_BIND_SUBNET: "malformed" }), /IPv4 CIDR/);
  assert.throws(() => actionConfig({ ...env, ACTION_BIND_SUBNET: "192.0.2.0/24" }), /match one local/);
});

test("dev checks the live bot under its monyo-bot name", async context => {
  const config = fixture(context);
  const { runner, calls } = fakeDev();
  await deploy(["dev"], { ...config, runner });
  const snapshots = calls.filter(call => call.at(-1) === "monyo-cloudflared");
  assert.ok(snapshots.length > 0);
  assert.ok(snapshots.every(call => call.includes("monyo-bot") && !call.includes("monyo-smoke")));
});
