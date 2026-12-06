import { authTime, fixtureSlackFetch } from "./slack-auth.ts";

globalThis.fetch = fixtureSlackFetch;
Date.now = () => authTime;
