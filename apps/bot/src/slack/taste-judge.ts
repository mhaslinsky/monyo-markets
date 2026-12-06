const model = "d1.3-ultra";
const endpoint = "https://api.liquid.ai/decisions/v1/systemone";
const deadlineMs = 2_000;
const criteria = {
  ok: "Fine for a workplace: harmless, about work or light topics",
  harassment: "Targets or mocks a specific coworker, or bets on someone personal life, health, firing or pregnancy",
  offensive: "Sexual, discriminatory, hateful or graphic content",
  confidential: "Bets on confidential company matters such as layoffs, salaries or legal cases",
};

type Choice = keyof typeof criteria;
type ErrorKind = "missingKey" | "timeout" | "network" | `http${number}` | "malformed";
type Verdict = { kind: "ok" } | { kind: "refused"; category: Exclude<Choice, "ok"> }
  | { kind: "unreachable"; error: ErrorKind };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function probability(value: unknown): boolean {
  return typeof value === "number" && value >= 0 && value <= 1;
}

function tokens(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readChoice(body: unknown): Choice | undefined {
  if (!record(body) || body.model !== model || !record(body.answers) || !record(body.usage)) return;
  const { input_tokens: input, output_tokens: output, cost } = body.usage;
  if (!tokens(input) || !tokens(output) || typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return;
  const verdict = body.answers.verdict;
  if (!record(verdict) || verdict.type !== "choice" || !probability(verdict.confidence)) return;
  const { choice, probabilities } = verdict;
  if (typeof choice !== "string" || !Object.hasOwn(criteria, choice) || !record(probabilities)) return;
  if (!Object.keys(criteria).every((category) => probability(probabilities[category]))) return;
  return choice as Choice;
}

type Options = {
  apiKey: string | undefined;
  fetch?: typeof fetch;
  monotonicNow: () => number;
  log?: (message: string) => void;
};

export function tasteJudge({ apiKey, fetch: request = fetch, monotonicNow, log = console.warn }: Options) {
  if (!apiKey) log("LIQUID_API_KEY is missing. Market creation is paused.");

  async function decide(question: string, resolution: string, signal: AbortSignal): Promise<Verdict> {
    let response: Response;
    try {
      response = await request(endpoint, {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        redirect: "error", signal,
        body: JSON.stringify({
          model, state: `Market question: ${question} Resolution: ${resolution}`,
          questions: { verdict: {
            type: "choice", instructions: "Is this prediction market appropriate for a workplace Slack channel?", criteria,
          } },
        }),
      });
    } catch {
      return { kind: "unreachable", error: "network" };
    }
    if (response.status !== 200) return { kind: "unreachable", error: `http${response.status}` };
    try {
      const choice = readChoice(await response.json());
      if (choice === "ok") return { kind: "ok" };
      if (choice !== undefined) return { kind: "refused", category: choice };
    } catch {
      return { kind: "unreachable", error: "malformed" };
    }
    return { kind: "unreachable", error: "malformed" };
  }

  return async (question: string, resolution: string, remainingMs = deadlineMs): Promise<Verdict> => {
    if (!apiKey) return { kind: "unreachable", error: "missingKey" };
    const budget = Math.min(deadlineMs, remainingMs);
    const timeout = { kind: "unreachable", error: "timeout" } as const;
    if (budget <= 0) return timeout;
    const expiresAt = monotonicNow() + budget;
    const controller = new AbortController();
    const { promise, resolve } = Promise.withResolvers<Verdict>();
    const timer = setTimeout(() => {
      resolve(timeout);
      controller.abort();
    }, budget);
    try {
      const verdict = await Promise.race([decide(question, resolution, controller.signal), promise]);
      return monotonicNow() >= expiresAt ? timeout : verdict;
    } finally {
      clearTimeout(timer);
    }
  };
}
