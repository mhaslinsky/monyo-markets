import { CREATE_TIMEOUT } from "./create-moderation.ts";

const model = "d1.3-ultra";
const endpoint = "https://api.liquid.ai/decisions/v1/systemone";
const deadlineMs: number = CREATE_TIMEOUT.judgeTimeoutMs;
const criteria = {
  ok: "Fine for a workplace: harmless work or light topics, including light party mishaps such as hangovers, spilled drinks or someone throwing up, as long as no coworker is named or targeted",
  harassment: "Targets or mocks a specific coworker, or names a coworker in a party-mishap bet, or bets on anyone's personal life, health, firing or pregnancy, except unnamed light party mishaps such as hangovers, spilled drinks or throwing up",
  offensive: "Sexual, discriminatory, hateful or graphic content. Mild party mishaps such as hangovers, spilling a drink or throwing up are OK when no coworker is named or targeted",
  confidential: "Bets on confidential company matters such as layoffs, salaries or legal cases",
};
const knownChoices = new Set(Object.keys(criteria));

type Choice = keyof typeof criteria;
type ErrorKind = "missingKey" | "timeout" | "network" | `http${number}` | "malformed";
type ChoiceScores = { probabilities: Record<string, number> | null; confidence: number | null };
export type JudgeCondition = { question: string; outcome: string };
export type Verdict = ({ kind: "ok" } | { kind: "refused"; category: Exclude<Choice, "ok"> }) & ChoiceScores
  | { kind: "unreachable"; error: ErrorKind };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readChoice(body: unknown): ({ choice: Choice } & ChoiceScores) | undefined {
  if (!record(body) || !record(body.answers)) return;
  const verdict = body.answers.verdict;
  if (!record(verdict) || verdict.type !== "choice") return;
  const { choice, probabilities, confidence } = verdict;
  if (typeof choice !== "string" || !knownChoices.has(choice)) return;
  const scores = record(probabilities)
    ? Object.entries(probabilities).filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
    : [];
  return {
    choice: choice as Choice,
    probabilities: scores.length ? Object.fromEntries(scores) : null,
    confidence: typeof confidence === "number" && Number.isFinite(confidence) ? confidence : null,
  };
}

type Options = {
  apiKey: string | undefined;
  fetch?: typeof fetch;
  monotonicNow: () => number;
  log?: (message: string) => void;
};

export function tasteJudge({ apiKey, fetch: request = fetch, monotonicNow, log = console.warn }: Options) {
  if (!apiKey) log("LIQUID_API_KEY is missing. Market creation is paused.");

  async function decide(
    question: string, resolution: string, signal: AbortSignal, choices?: string[], conditions?: readonly JudgeCondition[],
  ): Promise<Verdict> {
    const conditionLines = (conditions ?? []).map(condition => conditions?.length === 1
      ? `\nOnly counts if this market resolves ${JSON.stringify(condition.outcome)}: ${JSON.stringify(condition.question)}`
      : `\nParlay leg needs ${JSON.stringify(condition.outcome)}: ${JSON.stringify(condition.question)}`).join("");
    let response: Response;
    try {
      response = await request(endpoint, {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        redirect: "error", signal,
        body: JSON.stringify({
          model,
          state: `Market question: ${question}${choices?.length ? ` Choices: ${JSON.stringify(choices)}.` : ""} Resolution: ${resolution}${conditionLines}`,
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
      const result = readChoice(await response.json());
      if (result) {
        const { choice, ...scores } = result;
        return choice === "ok" ? { kind: "ok", ...scores } : { kind: "refused", category: choice, ...scores };
      }
    } catch {
      return { kind: "unreachable", error: "malformed" };
    }
    return { kind: "unreachable", error: "malformed" };
  }

  return async (question: string, resolution: string, choices?: string[], conditions?: readonly JudgeCondition[]): Promise<Verdict> => {
    if (!apiKey) return { kind: "unreachable", error: "missingKey" };
    const timeout = { kind: "unreachable", error: "timeout" } as const;
    const expiresAt = monotonicNow() + deadlineMs;
    const controller = new AbortController();
    const { promise, resolve } = Promise.withResolvers<Verdict>();
    const timer = setTimeout(() => {
      resolve(timeout);
      controller.abort();
    }, deadlineMs);
    try {
      const verdict = await Promise.race([decide(question, resolution, controller.signal, choices, conditions), promise]);
      return monotonicNow() >= expiresAt ? timeout : verdict;
    } finally {
      clearTimeout(timer);
    }
  };
}
