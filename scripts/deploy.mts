#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync } from "node:fs";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { tryLock } from "fs-native-extensions";
import { runSmokes } from "./deploy-smoke.mts";

const usage = "Usage: deploy.mts dev [--ref <sha>] [--if-changed] [--refresh-state] | live --tag <vYYYY.MM.DD[.n]>";
const fullSha = /^[a-f0-9]{40}$/;
const liveOrigin = "https://monyo-markets.haslinsky.net";
const liveContainers = ["monyo-smoke", "monyo-next", "monyo-cloudflared"];
const alpine = "alpine";
const actionPort = "8081";
const redact = (line: string) => line.replace(/x(app|oxb|oxp)-[\w-]+/g, "x$1-REDACTED");

type Options = { mode: "dev"; ref?: string; ifChanged: boolean; refreshState: boolean } | { mode: "live"; tag: string };
type Program = "git" | "docker" | "curl";
export type Runner = (program: Program, args: string[], options?: {
  cwd?: string;
  input?: string;
}) => { status: number; stdout: string };
export type Command = (program: Program, args: string[], options?: NonNullable<Parameters<Runner>[2]> & {
  allowExit?: number[];
  onFailure?: (stdout: string) => void;
}) => string;
export type Stack = ReturnType<typeof stackFor>;
export type Log = (line: string) => void;

export function parseArgs([mode, ...flags]: string[]): Options {
  if (mode === "live" && flags.length === 2 && flags[0] === "--tag") {
    const tag = flags[1];
    if (!/^v\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/.test(tag)) {
      throw new Error("Live deploy requires a vYYYY.MM.DD[.n] release tag.");
    }
    return { mode, tag };
  }
  if (mode !== "dev") throw new Error(usage);
  const options: Options = { mode, ifChanged: false, refreshState: false };
  const seen = new Set<string>();
  while (flags.length) {
    const flag = flags.shift()!;
    if (seen.has(flag)) throw new Error(usage);
    seen.add(flag);
    switch (flag) {
      case "--ref": {
        const ref = flags.shift();
        if (!ref || !/^[a-f0-9]{7,40}$/.test(ref)) throw new Error("--ref requires a commit SHA.");
        options.ref = ref;
        break;
      }
      case "--if-changed": options.ifChanged = true; break;
      case "--refresh-state": options.refreshState = true; break;
      default: throw new Error(usage);
    }
  }
  return options;
}

const run: Runner = (program, args, options) => {
  const path = ["/opt/homebrew/bin", "/Applications/Docker.app/Contents/Resources/bin",
    "/usr/local/bin", process.env.PATH].join(":");
  const result = spawnSync(program, args, {
    ...options, env: { ...process.env, PATH: path, GIT_TERMINAL_PROMPT: "0" },
    encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status === null) {
    throw new Error(`${program} did not complete (${(result.error as NodeJS.ErrnoException)?.code ?? result.signal}).`);
  }
  return { status: result.status, stdout: result.stdout };
};

function stackFor(mode: Options["mode"], home: string) {
  const dev = mode === "dev";
  const prefix = dev ? "monyo-dev" : "monyo";
  return {
    dev,
    bot: dev ? "monyo-dev-bot" : "monyo-smoke",
    site: dev ? "monyo-dev-next" : "monyo-next",
    siteAlias: `${prefix}-site`,
    actionNet: `${prefix}-action-net`,
    siteNet: `${prefix}-site-net`,
    egressNet: `${prefix}-bot-egress`,
    volume: dev ? "monyo-dev-data" : "monyo-smoke-data",
    botEnv: join(home, dev ? ".env.dev" : ".env"),
    siteEnv: join(home, dev ? ".env.site.dev" : ".env.site"),
  };
}

function envValue(file: string, key: string) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/).map(line => line.trimStart())
    .filter(line => line.split("=", 1)[0] === key);
  return lines.length === 1 && lines[0].startsWith(`${key}=`) ? lines[0].slice(key.length + 1) : undefined;
}

function validateEnv(stack: Stack, log: Log) {
  if (stack.dev && envValue(stack.botEnv, "SLACK_MODE") !== "off") {
    throw new Error(".env.dev must set SLACK_MODE=off exactly once.");
  }
  const origin = envValue(stack.siteEnv, "SITE_ORIGIN");
  const url = origin && URL.parse(origin);
  if (!url || url.protocol !== "https:" || url.origin !== origin ||
      (stack.dev ? origin === liveOrigin : origin !== liveOrigin)) {
    throw new Error("SITE_ORIGIN does not match the deployment environment.");
  }
  log("SITE_ORIGIN host matches");
  const botSecret = envValue(stack.botEnv, "ACTION_SECRET")?.trim();
  const siteSecret = envValue(stack.siteEnv, "ACTION_SECRET")?.trim();
  if (!botSecret || Buffer.byteLength(botSecret) < 32 || botSecret !== siteSecret) {
    throw new Error("ACTION_SECRET must match in both env files and be at least 32 bytes.");
  }
  if (botSecret === envValue(stack.siteEnv, "SESSION_SECRET")?.trim() ||
      botSecret === envValue(stack.botEnv, "SESSION_SECRET")?.trim()) {
    throw new Error("ACTION_SECRET must differ from SESSION_SECRET.");
  }
  log("secrets match");
  log("action secret differs from session secret");
  return url;
}

function remoteRevision(command: Command, options: Options) {
  if (options.mode === "dev" && options.ref) return options.ref;
  const ref = options.mode === "dev" ? "refs/heads/main" : `refs/tags/${options.tag}`;
  const lines = command("git", options.mode === "dev"
    ? ["ls-remote", "--heads", "origin", ref]
    : ["ls-remote", "--tags", "origin", ref, `${ref}^{}`]);
  const refs = new Map(lines.split("\n").filter(Boolean).map(line => {
    const [sha, name] = line.split("\t");
    return [name, sha];
  }));
  const direct = refs.get(ref);
  if (!direct || !fullSha.test(direct)) {
    throw new Error(options.mode === "dev" ? "origin/main was not found." : `Release tag ${options.tag} was not found on origin.`);
  }
  const sha = refs.get(`${ref}^{}`) ?? direct;
  if (!fullSha.test(sha)) throw new Error("Invalid revision returned by origin.");
  return sha;
}

function build(command: Command, ref: string, log: Log) {
  const origin = command("git", ["remote", "get-url", "origin"]);
  const scratch = mkdtempSync(join(tmpdir(), "monyo-deploy-"));
  try {
    const cwd = join(scratch, "checkout");
    command("git", ["clone", "--quiet", "--no-checkout", "--", origin, cwd]);
    const revision = command("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd });
    if (!fullSha.test(revision) || !revision.startsWith(ref)) throw new Error("Clone did not resolve the requested commit.");
    command("git", ["checkout", "--quiet", "--detach", revision], { cwd });
    const botImage = `monyo-smoke:${revision.slice(0, 7)}`;
    const siteImage = `monyo-next:${revision.slice(0, 7)}`;
    command("docker", ["build", "--quiet", "-t", botImage, "."], { cwd });
    log(`built ${botImage}`);
    command("docker", ["build", "--quiet", "-f", "apps/site/Dockerfile", "-t", siteImage, "."], { cwd });
    log(`built ${siteImage}`);
    const bindCheck = 'import { actionConfig } from "./apps/bot/src/actions/index.ts";'
      + 'if (actionConfig({ACTION_PORT:"8081",ACTION_SECRET:"x".repeat(32),ACTION_BIND_SUBNET:"127.0.0.1/32"})?.host !== "127.0.0.1") process.exit(1);';
    try {
      command("docker", ["run", "--rm", "--network", "none", "--entrypoint", "node", botImage,
        "--input-type=module", "--eval", bindCheck]);
    } catch {
      throw new Error("Bot image failed the action-network binding check.");
    }
    return { revision, botImage, siteImage };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function liveSnapshot(command: Command) {
  const output = command("docker", ["container", "inspect", "--format",
    "{{.Id}} {{.State.StartedAt}}", ...liveContainers]);
  if (output.split("\n").length !== liveContainers.length ||
      output.split("\n").some(line => !/^\S+ \S+$/.test(line))) {
    throw new Error("Could not record live container IDs and start times.");
  }
  return output;
}

function ensureNetwork(command: Command, name: string, internal: boolean, create: boolean) {
  const exists = command("docker", ["network", "ls", "--filter", `name=^${name}$`, "--format", "{{.Name}}"])
    .split("\n").includes(name);
  if (!exists && create) command("docker", ["network", "create", ...(internal ? ["--internal"] : []), name]);
  const setting = command("docker", ["network", "inspect", "--format", "{{.Internal}}", name]);
  if (setting !== String(internal)) throw new Error(`Incorrect isolation setting on ${name}.`);
}

function removeContainer(command: Command, name: string) {
  const names = command("docker", ["ps", "--all", "--filter", `name=^/${name}$`, "--format", "{{.Names}}"]);
  if (names.split("\n").includes(name)) command("docker", ["rm", "-f", name]);
}

function backup(command: Command, home: string, revision: string, log: Log) {
  command("docker", ["volume", "inspect", "--format", "{{.Name}}", "monyo-smoke-data"]);
  const backups = join(home, "backups");
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replaceAll(/[-:]/g, "").slice(0, 15) + "Z";
  command("docker", ["run", "--rm", "--network", "none", "-v", "monyo-smoke-data:/data:ro",
    "-v", `${backups}:/backup`, alpine, "cp", "/data/state.json", `/backup/state-${stamp}-pre-bot-${revision.slice(0, 7)}.json`]);
  log("backup-ok");
}

function refresh(command: Command, stack: Stack, botImage: string, log: Log) {
  command("docker", ["volume", "inspect", "--format", "{{.Name}}", "monyo-smoke-data"]);
  const copy = `
    import { chownSync, copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
    const scratch = mkdtempSync("/data/.refresh-");
    const files = ["state.json", "directory.json"];
    try {
      for (const name of files) {
        const target = scratch + "/" + name;
        copyFileSync("/live/" + name, target);
        JSON.parse(readFileSync(target, "utf8"));
        chownSync(target, 1000, 1000);
      }
      for (const name of files) renameSync(scratch + "/" + name, "/data/" + name);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  `;
  command("docker", ["run", "--rm", "--network", "none", "-v", "monyo-smoke-data:/live:ro",
    "-v", `${stack.volume}:/data`, "--user", "0:0", "--entrypoint", "node", botImage, "--input-type=module", "--eval", copy]);
  log("dev state refreshed");
}

function deployContainers(command: Command, stack: Stack, images: ReturnType<typeof build>, origin: URL, refreshState: boolean, log: Log) {
  ensureNetwork(command, stack.egressNet, false, true);
  ensureNetwork(command, stack.actionNet, true, true);
  ensureNetwork(command, stack.siteNet, false, stack.dev);
  const subnets = command("docker", ["network", "inspect", "--format",
    "{{range .IPAM.Config}}{{println .Subnet}}{{end}}", stack.actionNet]).split(/\s+/);
  const ipv4 = subnets.filter(subnet => isIPv4(subnet.split("/")[0]));
  if (ipv4.length !== 1) throw new Error("The action network must have one IPv4 subnet.");
  if (stack.dev) command("docker", ["volume", "create", stack.volume]);
  if (refreshState) {
    removeContainer(command, stack.site);
    removeContainer(command, stack.bot);
    refresh(command, stack, images.botImage, log);
  }
  removeContainer(command, stack.bot);
  command("docker", ["create", "--name", stack.bot, "--restart", "unless-stopped", "--network", stack.egressNet,
    "--env-file", stack.botEnv, "-e", "DATA_DIR=/data", "-e", `ACTION_PORT=${actionPort}`,
    "-e", `ACTION_BIND_SUBNET=${ipv4[0]}`, ...(stack.dev ? ["-e", "SLACK_MODE=off", "-e", `SITE_ORIGIN=${origin.origin}`] : []),
    "-v", `${stack.volume}:/data`, images.botImage]);
  command("docker", ["network", "connect", stack.actionNet, stack.bot]);
  command("docker", ["start", stack.bot]);
  if (!stack.dev) removeContainer(command, "monyo-site");

  removeContainer(command, stack.site);
  command("docker", ["create", "--name", stack.site, "--restart", "unless-stopped", "--network", stack.siteNet,
    "--network-alias", stack.siteAlias, "--read-only", "--tmpfs", "/tmp", "--env-file", stack.siteEnv,
    "-e", "PORT=8080", "-e", "DATA_DIR=/data", "-e", `SITE_ORIGIN=${origin.origin}`,
    "-e", `ACTION_PORT=${actionPort}`, "-e", `ACTION_HOST=${stack.bot}`,
    "-v", `${stack.volume}:/data:ro`, images.siteImage]);
  command("docker", ["network", "connect", stack.actionNet, stack.site]);
  command("docker", ["start", stack.site]);
}

function pidIsRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}

function acquireDeployLock(directory: string, log: Log) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Keep the file in place so every contender locks the same inode.
  const descriptor = openSync(join(directory, "pid"), "a+", 0o600);
  const busy = "A deployment holds deploy.lock.";
  try {
    if (!tryLock(descriptor)) throw new Error(busy);
    const owner = readFileSync(descriptor, "utf8").trim();
    if (owner) {
      const pid = Number(owner);
      if (!/^[1-9]\d*$/.test(owner) || pid > 0x7fffffff) {
        throw new Error("Deploy lock contains an invalid PID.");
      }
      if (pidIsRunning(pid)) throw new Error(busy);
      ftruncateSync(descriptor, 0);
      log(`removed stale deploy lock from pid ${pid}`);
    }
    writeFileSync(descriptor, `${process.pid}\n`);
  } catch (error) {
    closeSync(descriptor);
    throw error;
  }
  return () => {
    try {
      ftruncateSync(descriptor, 0);
    } finally {
      closeSync(descriptor);
    }
  };
}

export async function deploy(args: string[], {
  runner = run, home = join(homedir(), "monyo-smoke"), log: writeLog = console.log, wait = delay,
}: { runner?: Runner; home?: string; log?: Log; wait?: (ms: number) => Promise<unknown> } = {}) {
  const options = parseArgs(args);
  const log = (line: string) => writeLog(redact(line));
  const command: Command = (program, argv, settings) => {
    const { allowExit, onFailure, ...runOptions } = settings ?? {};
    const result = runner(program, argv, runOptions);
    if (result.status !== 0 && !allowExit?.includes(result.status)) {
      onFailure?.(result.stdout.trim());
      throw new Error(`${program} ${argv[0]} failed (exit ${result.status}).`);
    }
    return result.stdout.trim();
  };
  const ref = remoteRevision(command, options);
  const stamp = join(home, "dev-deployed-sha");
  const lock = join(home, "deploy.lock");
  const stack = stackFor(options.mode, home);
  const ifChanged = options.mode === "dev" && options.ifChanged && !options.refreshState;
  const isCurrent = () => {
    if (!ifChanged || !existsSync(stamp)) return false;
    const revision = readFileSync(stamp, "utf8").trim();
    return fullSha.test(revision) && revision.startsWith(ref);
  };
  const unlock = acquireDeployLock(lock, log);
  try {
    if (isCurrent()) {
      log(`dev already deployed ${ref}`);
      return;
    }
    const origin = validateEnv(stack, log);
    const before = stack.dev ? liveSnapshot(command) : undefined;
    let revision: string;
    try {
      const images = build(command, ref, log);
      revision = images.revision;
      if (stack.dev) rmSync(stamp, { force: true });
      else backup(command, home, images.revision, log);
      deployContainers(command, stack, images, origin, options.mode === "dev" && options.refreshState, log);
      await runSmokes(command, stack, images.botImage, origin, log, wait);
    } finally {
      if (before !== undefined) {
        if (liveSnapshot(command) !== before) throw new Error("Live containers changed during dev deploy.");
        log("live containers untouched");
      }
    }
    if (stack.dev) {
      const pending = join(lock, "dev-deployed-sha");
      writeFileSync(pending, `${revision}\n`, { mode: 0o600 });
      renameSync(pending, stamp);
    }
    log(`${options.mode} deployed ${revision}`);
  } finally {
    unlock();
  }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    await deploy(args, { home: args[0] === "dev" ? process.env.MONYO_DEPLOY_HOME : undefined });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Deploy failed.";
    console.error(redact(message));
    process.exitCode = 1;
  }
}
