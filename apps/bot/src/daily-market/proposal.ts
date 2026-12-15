import { isChoiceList, replyObject } from "@monyo-markets/contract";
import type { CandidateDetails } from "@monyo-markets/contract";
import type { Action } from "../engine/index.ts";
import { statusSource } from "./status-sources.ts";
import type { StatusSource } from "./status-sources.ts";

type Creation = Extract<Action, { kind: "create" }>;
export type Proposal = Creation & { dataSource?: StatusSource; details?: CandidateDetails };
export const dayMs = 86_400_000;
// Daily markets settle soon after betting stops so they never sit locked for weeks.
export const decideWithinMs = 2 * dayMs;

export function redact(text: string): string {
  return text
    .replace(/<[@!][^>\n]*>/g, "[mention]")
    .replace(/\b[UW][A-Z0-9]{8,}\b/g, "[user]")
    .replace(/@[\p{L}\p{N}_.-]+/gu, "[mention]");
}

export function utc(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== (value.length === 20 ? value.replace(/Z$/, ".000Z") : value)) return NaN;
  return time;
}

type TimingFailure = {
  reason: "bad times" | "bad counting window" | "decide too late";
  closeAt: string;
  decideAt: string;
};
export type ProposalFailure = "not JSON" | "multiple objects" | "model skipped" | "unknown field"
  | "bad skip" | "bad candidates" | "bad question" | "bad criteria" | "bad market kind" | "bad choices" | "bad data source"
  | DetailFailure | TimingFailure;
type DetailFailure = "bad catalyst" | "bad category" | "bad prior" | "catalyst outside window" | "prior out of range";

function rejectedTimestamp(value: unknown): string {
  if (typeof value !== "string") return "(missing or non-string)";
  const timestampShape = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d| ?UTC)?)?$/;
  return timestampShape.test(value) ? value : "(not a timestamp)";
}

export const maxCandidates = 5;

export function proposal(text: string, now: number): Proposal | ProposalFailure {
  const value = replyObject(text);
  if (typeof value === "string") return value;
  return checkedProposal(value, now);
}

// A bare proposal object counts as a list of one so a model that ignores the list format still works.
export function candidates(text: string, now: number): (Proposal | ProposalFailure)[] | "not JSON" | "multiple objects" | "bad candidates" {
  const value = replyObject(text);
  if (typeof value === "string") return value;
  if (!Object.hasOwn(value, "candidates")) return [checkedProposal(value, now)];
  const list = value.candidates;
  if (Object.keys(value).length !== 1 || !Array.isArray(list) || !list.length || list.length > maxCandidates) return "bad candidates";
  return list.map((item) => item !== null && typeof item === "object" && !Array.isArray(item)
    ? checkedProposal(item as Record<string, unknown>, now) : "bad candidates");
}

function checkedProposal(value: Record<string, unknown>, now: number): Proposal | ProposalFailure {
  const fields = Object.keys(value);
  const { skip, reason, question, criteria, marketKind, choices, closeAt: close, decideAt: decide } = value;
  if (Object.hasOwn(value, "skip")) {
    if (skip === true && fields.length === 2 && typeof reason === "string" && reason.trim()) return "model skipped";
    return "bad skip";
  }
  if (fields.some((field) => !["question", "criteria", "marketKind", "choices", "closeAt", "decideAt", "dataSource", "countWindowStart",
    "countWindowEnd", "catalyst", "category", "estimatedPrior"].includes(field))) {
    return "unknown field";
  }
  if (typeof question !== "string" || !question.trim() || question.length > 150) return "bad question";
  if (typeof criteria !== "string" || !criteria.trim() || criteria.length > 1200) return "bad criteria";
  if (marketKind !== "binary" && marketKind !== "choice") return "bad market kind";
  if (marketKind === "binary" ? Object.hasOwn(value, "choices") : !isChoiceList(choices)) return "bad choices";
  const dataSource = marketKind === "binary" ? statusSource(value.dataSource) : undefined;
  if (Object.hasOwn(value, "dataSource") && !dataSource) return "bad data source";
  const closeAt = utc(close);
  const decideAt = utc(decide);
  const timingFailure = (reason: TimingFailure["reason"]): TimingFailure => ({
    reason, closeAt: rejectedTimestamp(close), decideAt: rejectedTimestamp(decide),
  });
  if (!Number.isFinite(closeAt) || !Number.isFinite(decideAt)
    || closeAt < now + dayMs || closeAt > now + 14 * dayMs || decideAt < closeAt) return timingFailure("bad times");
  // statusMarket replaces a status-source proposal with its own window and decide time.
  if (!dataSource) {
    let decideFrom = closeAt;
    if (value.countWindowStart !== null) {
      const windowStart = utc(value.countWindowStart);
      const windowEnd = utc(value.countWindowEnd);
      if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || closeAt > windowStart || windowStart >= windowEnd
        || windowEnd > decideAt) return timingFailure("bad counting window");
      decideFrom = windowEnd;
    } else if (Object.hasOwn(value, "countWindowEnd") && value.countWindowEnd !== null) return timingFailure("bad counting window");
    if (decideAt > decideFrom + decideWithinMs) return timingFailure("decide too late");
  }
  const labels = Array.isArray(choices) ? choices.map(redact) : undefined;
  if (labels && !isChoiceList(labels)) return "bad choices";
  // Status-source markets skip these fields: the bot rewrites their question, window and line.
  const details = dataSource ? undefined : checkedDetails(value, now, decideAt, marketKind === "binary");
  if (typeof details === "string") return details;
  return { kind: "create", question: redact(question.trim()), criteria: redact(criteria.trim()), marketKind,
    ...(labels ? { choices: labels } : {}), closeAt, decideAt, ...(dataSource ? { dataSource } : {}), ...(details ? { details } : {}) };
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function shortText(value: unknown, limit: number): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= limit;
}

function checkedPrior(prior: unknown): CandidateDetails["estimatedPrior"] {
  if (!record(prior, ["yes", "yesCase", "noCase"]) || typeof prior.yes !== "number" || !(prior.yes >= 0 && prior.yes <= 1)
    || !shortText(prior.yesCase, 160) || !shortText(prior.noCase, 160)) return undefined;
  return { yes: prior.yes, yesCase: redact(prior.yesCase.trim()), noCase: redact(prior.noCase.trim()) };
}

// A choice market has no single YES side, so its prior is optional and never gated.
function checkedDetails(value: Record<string, unknown>, now: number, decideAt: number, binary: boolean): CandidateDetails | DetailFailure {
  const { catalyst, category } = value;
  if (!record(catalyst, ["event", "date"]) || !shortText(catalyst.event, 120) || !Number.isFinite(utc(catalyst.date))) return "bad catalyst";
  if (!shortText(category, 24)) return "bad category";
  const estimatedPrior = checkedPrior(value.estimatedPrior);
  if (!estimatedPrior && (binary || value.estimatedPrior !== undefined)) return "bad prior";
  const date = utc(catalyst.date);
  if (date <= now || date > decideAt) return "catalyst outside window";
  if (binary && estimatedPrior && (estimatedPrior.yes < 0.25 || estimatedPrior.yes > 0.75)) return "prior out of range";
  return {
    catalyst: { event: redact(catalyst.event.trim()), date }, category: redact(category.trim()), ...(estimatedPrior ? { estimatedPrior } : {}),
  };
}
