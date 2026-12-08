import { siteActionConfig } from "./actions.ts";

export const START_PATH = "/auth/start";
export const CALLBACK_PATH = "/auth/callback";
export const DISMISS_ANNOUNCEMENT_PATH = "/announcement/dismiss";
export const BONYO_CHAT_PATH = "/bonyo/chat";
export const PROBE_PATH = "/probe/balance";

export function siteConfig(env: NodeJS.ProcessEnv) {
  function required(name: string) {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
  }
  const origin = required("SITE_ORIGIN");
  const url = URL.parse(origin);
  if (url?.protocol !== "https:" || url.origin !== origin) throw new Error("SITE_ORIGIN must be an HTTPS origin");
  const slackWorkspaceUrl = required("SLACK_WORKSPACE_URL");
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.slack\.com\/$/.test(slackWorkspaceUrl)) {
    throw new Error("SLACK_WORKSPACE_URL must match https://<workspace>.slack.com/");
  }
  const secret = required("SESSION_SECRET");
  if (Buffer.byteLength(secret) < 32) throw new Error("SESSION_SECRET must be at least 32 bytes");
  const portValue = required("PORT");
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  const modelToken = env.MODEL_HELPER_TOKEN?.trim();
  const modelUrl = URL.parse(env.MODEL_HELPER_URL?.trim() ?? "");
  const modelHelper = modelToken && modelUrl && ["http:", "https:"].includes(modelUrl.protocol)
    ? { baseUrl: modelUrl.href, token: modelToken } : undefined;
  return {
    origin, host: url.host, secret, port, slackWorkspaceUrl, dataDir: required("DATA_DIR"),
    action: siteActionConfig(env, secret), modelHelper,
    marketChannel: required("MARKET_CHANNEL_ID"),
    slack: {
      clientId: required("SLACK_CLIENT_ID"), clientSecret: required("SLACK_CLIENT_SECRET"),
      teamId: required("SLACK_TEAM_ID"), redirectUri: origin + CALLBACK_PATH,
    },
  };
}
