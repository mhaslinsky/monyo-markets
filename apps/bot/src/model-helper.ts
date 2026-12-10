import { createModelClient } from "@monyo-markets/contract";

export function modelHelperConfig(env: NodeJS.ProcessEnv) {
  const token = env.MODEL_HELPER_TOKEN?.trim();
  if (!token) return { error: "MODEL_HELPER_TOKEN is missing" } as const;
  const baseUrl = env.MODEL_HELPER_URL?.trim() || "http://host.docker.internal:48765";
  try {
    return { model: createModelClient({ baseUrl, token }) };
  } catch {
    return { error: "Invalid MODEL_HELPER_URL" } as const;
  }
}
