import { appendFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import type { JudgeCondition, Verdict } from "./taste-judge.ts";

const maxBytes = 1024 * 1024;

export function tasteVerdictLog(dataDir: string, now: () => number, log: (message: string, error: unknown) => void) {
  const path = join(dataDir, "taste-verdicts.jsonl");
  return (
    creatorId: string, question: string, resolution: string, choices: string[],
    result: Verdict, latencyMs: number, conditions?: readonly JudgeCondition[],
  ) => {
    try {
      const [verdict, probabilities, confidence] = result.kind === "unreachable"
        ? [result.error, null, null]
        : [result.kind === "ok" ? "ok" : result.category, result.probabilities, result.confidence];
      const line = JSON.stringify({
        at: new Date(now()).toISOString(), creatorId, question, resolution, choices,
        verdict, probabilities, confidence, latencyMs,
        ...(conditions?.length === 1 ? { condition: conditions[0] } : conditions?.length ? { conditions } : {}),
      }) + "\n";
      const bytes = Buffer.byteLength(line);
      if (bytes > maxBytes) throw new Error("Market taste verdict exceeds log file limit");
      const file = statSync(path, { throwIfNoEntry: false });
      if (file && !file.isFile()) throw new Error("Market taste verdict log is not a file");
      if (file && file.size + bytes > maxBytes) renameSync(path, `${path}.1`);
      appendFileSync(path, line, { mode: 0o600 });
    } catch (error) {
      log("Market taste verdict write failed", error);
    }
  };
}
