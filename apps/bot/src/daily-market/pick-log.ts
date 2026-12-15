import { appendFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import type { CandidateDetails } from "@monyo-markets/contract";

const maxBytes = 1024 * 1024;

type LoggedCandidate = { question: string } & Partial<Omit<CandidateDetails, "catalyst"> & { catalyst: { event: string; date: string } }>;

export type PickLogEntry =
  | { kind: "candidates"; date: string; candidates: string[]; offered: LoggedCandidate[]; skipped: { question?: string; reason: string }[] }
  | { kind: "pick"; date: string; pick: number | "auto"; question: string; outcome: string }
  | { kind: "expired"; date: string; candidates: string[] };

export function dailyPickLog(dataDir: string, now: () => number, log: (message: string, error: unknown) => void) {
  const path = join(dataDir, "daily-market-picks.jsonl");
  return (entry: PickLogEntry) => {
    try {
      const line = JSON.stringify({ at: new Date(now()).toISOString(), ...entry }) + "\n";
      const bytes = Buffer.byteLength(line);
      if (bytes > maxBytes) throw new Error("Daily market pick entry exceeds log file limit");
      const file = statSync(path, { throwIfNoEntry: false });
      if (file && !file.isFile()) throw new Error("Daily market pick log is not a file");
      if (file && file.size + bytes > maxBytes) renameSync(path, `${path}.1`);
      appendFileSync(path, line, { mode: 0o600 });
    } catch (error) {
      log("Daily market pick log write failed", error);
    }
  };
}
