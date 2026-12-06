import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { authTime, fixtureSlackFetch } from "./slack-auth.ts";

const fetchAction = globalThis.fetch;
globalThis.fetch = (input, options) =>
  process.env.ACTION_PORT && String(input) === `http://127.0.0.1:${process.env.ACTION_PORT}/action`
    ? fetchAction(input, options) : fixtureSlackFetch(input, options);
Date.now = () => authTime;

const mapGet = Map.prototype.get;
Map.prototype.get = function (key) {
  const value = mapGet.call(this, key);
  if (key === "UFAIL" && value?.name === "Fixture render fault") throw new Error("Creator profile lookup failed");
  return value;
};

const statePath = join(process.env.DATA_DIR ?? "", "state.json");
const readsPath = join(process.env.DATA_DIR ?? "", "state-reads");
const openFile = fs.openSync;
fs.openSync = (path, flags, mode) => {
  const descriptor = openFile(path, flags, mode);
  if (path === statePath && fs.existsSync(readsPath)) fs.appendFileSync(readsPath, "open\n");
  return descriptor;
};
syncBuiltinESMExports();
