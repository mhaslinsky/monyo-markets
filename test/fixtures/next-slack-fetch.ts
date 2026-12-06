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
