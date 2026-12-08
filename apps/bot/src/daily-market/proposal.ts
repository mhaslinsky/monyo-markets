import { isChoiceList } from "@monyo-markets/contract";
import type { Action } from "../engine/index.ts";
import { statusSource } from "./status-sources.ts";
import type { StatusSource } from "./status-sources.ts";

type Creation = Extract<Action, { kind: "create" }>;
export type Proposal = Creation & { dataSource?: StatusSource };
export const dayMs = 86_400_000;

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

type JsonObject = Record<string, unknown>;

function replyObject(text: string): JsonObject | "not JSON" | "multiple objects" {
  let object: JsonObject | undefined;
  let start = 0;
  let depth = 0;
  let quoted = false;
  let escaped = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (depth === 0) {
      if (char === "{" || char === "[") {
        start = index;
        depth = 1;
      }
      continue;
    }

    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    if (char === "{" || char === "[") depth++;
    if (char !== "}" && char !== "]") continue;
    depth--;
    if (depth !== 0 || text[start] !== "{") continue;

    try {
      const candidate: JsonObject = JSON.parse(text.slice(start, index + 1));
      if (object) return "multiple objects";
      object = candidate;
    } catch {
      return "not JSON";
    }
  }

  return depth === 0 && object ? object : "not JSON";
}

type ProposalFailure = "not JSON" | "multiple objects" | "model skipped" | "unknown field"
  | "bad skip" | "bad question" | "bad criteria" | "bad market kind" | "bad choices" | "bad times" | "bad counting window"
  | "bad data source";

export function proposal(text: string, now: number): Proposal | ProposalFailure {
  const value = replyObject(text);
  if (typeof value === "string") return value;
  const fields = Object.keys(value);
  const { skip, reason, question, criteria, marketKind, choices, closeAt: close, decideAt: decide } = value;
  if (Object.hasOwn(value, "skip")) {
    if (skip === true && fields.length === 2 && typeof reason === "string" && reason.trim()) return "model skipped";
    return "bad skip";
  }
  if (fields.some((field) => !["question", "criteria", "marketKind", "choices", "closeAt", "decideAt", "dataSource", "countWindowStart"].includes(field))) {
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
  if (!Number.isFinite(closeAt) || !Number.isFinite(decideAt)
    || closeAt < now + dayMs || closeAt > now + 14 * dayMs || decideAt < closeAt) return "bad times";
  if (value.countWindowStart !== null) {
    const windowStart = utc(value.countWindowStart);
    if (!Number.isFinite(windowStart) || closeAt > windowStart || windowStart >= decideAt) return "bad counting window";
  }
  const labels = Array.isArray(choices) ? choices.map(redact) : undefined;
  if (labels && !isChoiceList(labels)) return "bad choices";
  return { kind: "create", question: redact(question.trim()), criteria: redact(criteria.trim()), marketKind,
    ...(labels ? { choices: labels } : {}), closeAt, decideAt, ...(dataSource ? { dataSource } : {}) };
}
