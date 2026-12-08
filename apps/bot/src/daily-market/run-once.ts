import { webApi } from "@slack/bolt";
import { openConfiguredSlackMarket, slackConfig } from "../slack/index.ts";
import { dailyMarketConfig } from "./index.ts";

try {
  const daily = dailyMarketConfig(process.env);
  if (daily) {
    const config = slackConfig(process.env);
    const client = new webApi.WebClient(config.token, {
      rejectRateLimitedCalls: true, retryConfig: { retries: 0 }, timeout: 15_000,
    });
    const { engine, resolveDailyJob } = openConfiguredSlackMarket(config, daily, client, Date.now, () => performance.now());
    try {
      const job = await resolveDailyJob?.();
      if (!job || !await job.tick(true)) process.exitCode = 1;
    } finally {
      engine[Symbol.dispose]();
    }
  } else {
    console.info("Daily markets are off");
  }
} catch {
  console.error("Daily market setup failed");
  process.exitCode = 1;
}
