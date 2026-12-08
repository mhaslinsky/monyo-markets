import { webApi } from "@slack/bolt";
import type { dailyMarketJob } from "../daily-market/index.ts";

type Job = ReturnType<typeof dailyMarketJob>;
const initialBackoffMs = 5_000;
const maxBackoffMs = 300_000;
const maxTimerMs = 2_147_483_647;

export function startDailyJob(resolveJob: (signal: AbortSignal) => Promise<Job | undefined>) {
  const controller = new AbortController();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let backoffMs = initialBackoffMs;
  let warned = false;
  let job: Job | undefined;

  async function attempt() {
    try {
      job = await resolveJob(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!warned) {
        console.warn("Daily markets paused while Slack identity lookup retries");
        warned = true;
      }
      const retryAfterMs = error instanceof webApi.WebAPIRateLimitedError && Number.isFinite(error.retryAfter)
        ? error.retryAfter * 1000 : 0;
      const delay = Math.min(maxTimerMs, Math.max(backoffMs, Math.ceil(retryAfterMs)));
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void attempt();
      }, delay);
      backoffMs = Math.min(maxBackoffMs, backoffMs * 2);
      return;
    }
    if (!controller.signal.aborted) job?.start();
  }

  void attempt();
  return {
    stop() {
      controller.abort();
      clearTimeout(retryTimer);
      return job?.stop();
    },
  };
}
