export const statusSources = [
  { id: "github", name: "GitHub", historyUrl: "https://www.githubstatus.com/history", apiBase: "https://www.githubstatus.com" },
  { id: "openai", name: "OpenAI", historyUrl: "https://status.openai.com/history", apiBase: "https://status.openai.com" },
  { id: "cloudflare", name: "Cloudflare", historyUrl: "https://www.cloudflarestatus.com/history", apiBase: "https://www.cloudflarestatus.com" },
] as const;

export type StatusSource = typeof statusSources[number];

export function statusSource(value: unknown): StatusSource | undefined {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, "id") || Object.keys(value).length !== 1) return;
  return statusSources.find(({ id }) => id === (value as { id: unknown }).id);
}
