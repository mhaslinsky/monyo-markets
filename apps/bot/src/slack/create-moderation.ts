import type { TasteAuditAction } from "@monyo-markets/contract";
import type { tasteJudge } from "./taste-judge.ts";

const minuteMs = 60_000;
export const CREATE_TIMEOUT = { refusals: 3, windowMinutes: 15, timeoutMinutes: 15 } as const;
export const creationPaused = "Market creation is paused for a moment. Try again shortly.";
const reasons = {
  harassment: "This targets a coworker. Try rewording it.",
  offensive: "This contains offensive content. Try rewording it.",
  confidential: "This involves confidential company matters. Try rewording it.",
};

function retryIn(remainingMs: number): string {
  const minutes = Math.ceil(remainingMs / minuteMs);
  return `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export function createModeration(
  judge: ReturnType<typeof tasteJudge>, now: () => number,
  audit: (action: TasteAuditAction, question: string, reason: string) => void,
) {
  const attempts = new Map<string, { refusals: number[]; expiresAt: number; blocked: boolean }>();
  let outage: string | undefined;

  return async (actorId: string, question: string, criteria: string, remainingMs: number): Promise<string | undefined> => {
    const prior = attempts.get(actorId);
    const startedAt = now();
    if (prior?.blocked && prior.expiresAt > startedAt) return retryIn(prior.expiresAt - startedAt);

    const verdict = await judge(question, criteria, remainingMs);
    if (verdict.kind === "unreachable") {
      if (!outage) {
        audit("tasteJudgeDown", question, verdict.error);
        outage = verdict.error;
      }
      return creationPaused;
    }
    if (outage) {
      audit("tasteJudgeRecovered", question, outage);
      outage = undefined;
    }

    const finishedAt = now();
    const active = attempts.get(actorId);
    if (verdict.kind === "refused") audit("tasteRefusal", question, verdict.category);
    if (active?.blocked && active.expiresAt > finishedAt) return retryIn(active.expiresAt - finishedAt);
    if (verdict.kind === "ok") return;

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
    return blocked ? retryIn(timeoutMs) : reasons[verdict.category];
  };
}
