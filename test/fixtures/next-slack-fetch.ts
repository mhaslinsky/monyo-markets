import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { authTime, fixtureSlackFetch } from "./slack-auth.ts";

const fetchAction = globalThis.fetch;
globalThis.fetch = (input, options) =>
  ((process.env.ACTION_PORT && String(input) === `http://127.0.0.1:${process.env.ACTION_PORT}/action`) ||
    (process.env.MODEL_HELPER_URL && String(input) === `${process.env.MODEL_HELPER_URL}/v1/complete`))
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
const replacementPath = join(process.env.DATA_DIR ?? "", "state-replacement.json");
const directoryPath = join(process.env.DATA_DIR ?? "", "directory.json");
let replaceOnDirectoryRead = false;
const openFile = fs.openSync;
fs.openSync = (path, flags, mode) => {
  if (path === directoryPath && replaceOnDirectoryRead) {
    fs.renameSync(replacementPath, statePath);
    replaceOnDirectoryRead = false;
  }
  const descriptor = openFile(path, flags, mode);
  if (path === statePath && fs.existsSync(readsPath)) fs.appendFileSync(readsPath, "open\n");
  if (path === statePath && fs.existsSync(replacementPath)) replaceOnDirectoryRead = true;
  return descriptor;
};
syncBuiltinESMExports();

const parseJson = JSON.parse;
JSON.parse = (text, reviver) => {
  const value = parseJson(text, reviver);
  const market = value?.markets?.["fixture-results-invalid-market"];
  if (market?.question !== "Fixture render fault") return value;
  let validated = false;
  Object.defineProperty(market, "question", { enumerable: true, get() {
    if (validated) throw new Error("Fixture results market fault");
    validated = true;
    return "Fixture render fault";
  } });
  return value;
};
