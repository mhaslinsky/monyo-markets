export type ModelRequest = {
  model: "haiku" | "sonnet";
  system: string;
  prompt: string;
  web?: boolean;
  /** The Claude backend ignores this output token limit. */
  maxTokens?: number;
};

export type ModelResult =
  | { kind: "ok"; text: string }
  | { kind: "limited"; resetsAt?: string }
  | { kind: "error"; reason: string };

export function createModelClient({
  baseUrl, token, fetch: request = globalThis.fetch, timeoutMs = 75_000,
}: {
  baseUrl: string;
  token: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}): { complete(input: ModelRequest, callerSignal?: AbortSignal, timeoutOverrideMs?: number): Promise<ModelResult> } {
  const url = new URL("/v1/complete", baseUrl);
  return {
    async complete(input, callerSignal, timeoutOverrideMs) {
      const timeout = AbortSignal.timeout(timeoutOverrideMs ?? timeoutMs);
      const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
      try {
        const response = await request(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(input),
          signal,
        });
        if (!response.ok && response.status !== 429 && response.status !== 502) {
          return { kind: "error", reason: `HTTP ${response.status}` };
        }
        const body = await response.json();
        if (response.ok && typeof body?.text === "string") return { kind: "ok", text: body.text };
        if (response.status === 429 && body?.limited === true) {
          return typeof body.resetsAt === "string"
            ? { kind: "limited", resetsAt: body.resetsAt }
            : { kind: "limited" };
        }
        if (response.status === 502 && typeof body?.error === "string") {
          return { kind: "error", reason: body.error };
        }
        return { kind: "error", reason: "Invalid model response" };
      } catch {
        return { kind: "error", reason: timeout.aborted ? "Model request timed out" : "Model request failed" };
      }
    },
  };
}
