#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const label = "net.monyo.model-helper";
const library = join(homedir(), "Library");
const support = join(library, "Application Support", "monyo-model-helper");
const agents = join(library, "LaunchAgents");
const logs = join(library, "Logs");
const tokenFile = join(support, "token");
const plist = join(agents, `${label}.plist`);
const domain = `gui/${process.getuid!()}`;

mkdirSync(support, { recursive: true, mode: 0o700 });
try {
  writeFileSync(tokenFile, randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600 });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
}
chmodSync(tokenFile, 0o600);
mkdirSync(agents, { recursive: true });
mkdirSync(logs, { recursive: true });

const values: Record<string, string> = {
  NODE: process.execPath,
  ENTRY: fileURLToPath(new URL("../../apps/model-helper/server.ts", import.meta.url)),
  TOKEN_FILE: tokenFile,
  LOG: join(logs, "monyo-model-helper.log"),
};
const template = readFileSync(new URL(`./${label}.plist`, import.meta.url), "utf8");
writeFileSync(plist, template.replace(/@([A-Z_]+)@/g, (_match, key: string) =>
  values[key].replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")));

const target = `${domain}/${label}`;
const launchctl = "/bin/launchctl";
function loaded() {
  const result = spawnSync(launchctl, ["print", target], { stdio: "ignore" });
  if (result.status === null) throw result.error ?? new Error("launchctl print failed");
  return result.status === 0;
}

if (loaded()) {
  execFileSync(launchctl, ["bootout", target], { stdio: "inherit" });
  const deadline = performance.now() + 10_000;
  while (loaded()) {
    if (performance.now() >= deadline) throw new Error("Model helper did not unload");
    await delay(100);
  }
}
execFileSync(launchctl, ["bootstrap", domain, plist], { stdio: "inherit" });
