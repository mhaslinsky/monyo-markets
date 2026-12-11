import type { TasteAuditAction } from "@monyo-markets/contract";
import type { JudgeCondition, tasteJudge } from "./taste-judge.ts";
import type { tasteVerdictLog } from "./taste-verdict-log.ts";

const minuteMs = 60_000;
export const CREATE_TIMEOUT = {
  refusals: 3,
  windowMinutes: 15,
  timeoutMinutes: 15,
  judgeTimeoutMs: 10_000,
} as const;
export const creationPaused = "Market creation is paused for a moment. Try again shortly.";
const reasons = {
  harassment: "Markets can't bet on a coworker's personal life, health, job or relationships. Try a question about an event instead.",
  offensive: "Markets can't include sexual, hateful, discriminatory or graphic content. Try rewording it.",
  confidential: "Markets can't bet on confidential company matters like layoffs, salaries or legal cases. Try another topic.",
};

function retryIn(remainingMs: number): string {
  const minutes = Math.ceil(remainingMs / minuteMs);
  return `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

type Moderation = { refusal?: string; record?: () => void };

export function createModeration(
  judge: ReturnType<typeof tasteJudge>, now: () => number,
  audit: (action: TasteAuditAction, question: string, reason: string) => void,
  recordVerdict: ReturnType<typeof tasteVerdictLog>,
) {
  const attempts = new Map<string, { refusals: number[]; expiresAt: number; blocked: boolean }>();
  let outage: string | undefined;

  return async (
    actorId: string, question: string, criteria: string, choices?: string[], conditions?: readonly JudgeCondition[],
  ): Promise<Moderation> => {
    const prior = attempts.get(actorId);
    const startedAt = now();
    if (prior?.blocked && prior.expiresAt > startedAt) return { refusal: retryIn(prior.expiresAt - startedAt) };

    const verdict = await judge(question, criteria, choices, conditions);
    const finishedAt = now();
    recordVerdict(actorId, question, criteria, choices ?? [], verdict, finishedAt - startedAt, conditions);
    if (verdict.kind === "unreachable") {
      if (!outage) {
        outage = verdict.error;
        return { refusal: creationPaused, record: () => audit("tasteJudgeDown", question, verdict.error) };
      }
      return { refusal: creationPaused };
    }
    let record: (() => void) | undefined;
    if (outage) {
      const previousError = outage;
      record = () => audit("tasteJudgeRecovered", question, previousError);
      outage = undefined;
    }

    const active = attempts.get(actorId);
    if (verdict.kind === "refused") {
      const previousRecord = record;
      record = () => {
        previousRecord?.();
        audit("tasteRefusal", question, verdict.category);
      };
    }
    if (active?.blocked && active.expiresAt > finishedAt) return { refusal: retryIn(active.expiresAt - finishedAt), record };
    if (verdict.kind === "ok") return { record };

    for (const [id, attempt] of attempts) {
      if (attempt.expiresAt <= finishedAt) attempts.delete(id);
    }
    const windowMs = CREATE_TIMEOUT.windowMinutes * minuteMs;
    const refusals = attempts.get(actorId)?.refusals.filter((at) => at > finishedAt - windowMs) ?? [];
    refusals.push(finishedAt);
    const blocked = refusals.length >= CREATE_TIMEOUT.refusals;
    const timeoutMs = CREATE_TIMEOUT.timeoutMinutes * minuteMs;
    attempts.set(actorId, {
      refusals: blocked ? [] : refusals, blocked, expiresAt: finishedAt + (blocked ? timeoutMs : windowMs),
    });
    return { refusal: blocked ? retryIn(timeoutMs) : reasons[verdict.category], record };
  };
}
