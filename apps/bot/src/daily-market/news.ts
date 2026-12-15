import { dayMs, redact } from "./proposal.ts";

export type NewsItem = { title: string; url: string; date: string | null; excerpt: string };
export type NewsResult = { kind: "ok"; items: NewsItem[] } | { kind: "missing"; reason: string };
export type SearchQuery = {
  objective: string; queries: string[]; maxResults: number; excerptChars: number; afterDate: string; includeDomains?: string[];
};

const searchUrl = "https://api.parallel.ai/v1/search";
const searchTimeoutMs = 15_000;
const maxResults = 10;
const excerptChars = 400;
const fieldChars = 300;
// Without a domain filter most results were competitor marketing pages, not reporting.
export const newsDomains = [
  "americanbanker.com", "bankingdive.com", "paymentsdive.com", "finextra.com", "reuters.com", "cnbc.com",
  "techcrunch.com", "consumerfinance.gov", "ftc.gov", "pymnts.com",
];

function text(value: unknown, limit: number): string {
  return typeof value === "string" ? redact(value.replace(/\s+/g, " ").trim()).slice(0, limit) : "";
}

export async function parallelSearch(key: string | undefined, fetchSearch: typeof fetch, caller: AbortSignal, query: SearchQuery): Promise<NewsResult> {
  if (!key) return { kind: "missing", reason: "no-key" };
  const timeout = AbortSignal.timeout(searchTimeoutMs);
  let body: unknown;
  try {
    const response = await fetchSearch(searchUrl, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", "x-api-key": key },
      signal: AbortSignal.any([caller, timeout]),
      body: JSON.stringify({
        objective: query.objective,
        search_queries: query.queries,
        mode: "fast",
        max_chars_total: query.maxResults * query.excerptChars,
        advanced_settings: {
          max_results: query.maxResults,
          source_policy: { after_date: query.afterDate, ...(query.includeDomains ? { include_domains: query.includeDomains } : {}) },
        },
      }),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return { kind: "missing", reason: `http-${response.status}` };
    }
    body = await response.json();
  } catch {
    return { kind: "missing", reason: timeout.aborted ? "timeout" : "error" };
  }
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return { kind: "missing", reason: "bad-response" };
  const items: NewsItem[] = [];
  for (const result of results.slice(0, query.maxResults)) {
    const { title, url, publish_date: published, excerpts } = (result ?? {}) as Record<string, unknown>;
    const link = text(url, fieldChars);
    if (!/^https?:\/\//.test(link)) continue;
    const excerpt = text(Array.isArray(excerpts) ? excerpts.filter((part) => typeof part === "string").join(" ") : "", query.excerptChars);
    const date = typeof published === "string" && /^\d{4}-\d\d-\d\d$/.test(published) ? published : null;
    items.push({ title: text(title, fieldChars), url: link, date, excerpt });
  }
  return items.length ? { kind: "ok", items } : { kind: "missing", reason: "empty" };
}

export function searchNews(key: string | undefined, fetchNews: typeof fetch, now: number, caller: AbortSignal): Promise<NewsResult> {
  return parallelSearch(key, fetchNews, caller, {
    objective: "Public news from the last two days about financial technology, banks, cash advance apps like Dave, secured credit cards and credit building.",
    queries: ["fintech news", "bank industry news", "cash advance app news", "secured card credit building news"],
    maxResults,
    excerptChars,
    afterDate: new Date(now - 2 * dayMs).toISOString().slice(0, 10),
    includeDomains: newsDomains,
  });
}
