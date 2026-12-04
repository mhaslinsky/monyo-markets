import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { webApi } from "@slack/bolt";
import { replaceFile } from "./storage.ts";

const REFRESH_MS = 60_000;
const DEADLINE_MS = 10_000;

type DirectoryOptions = {
  dataDir: string;
  marketChannel: string;
  client: (signal: AbortSignal) => Pick<webApi.WebClient["conversations"], "members">;
  now: () => number;
  monotonicNow: () => number;
  log: (message: string, error: unknown) => void;
  schedule?: (tick: () => Promise<void>, interval: number) => () => void;
};

function scheduleInterval(tick: () => Promise<void>, interval: number) {
  const timer = setInterval(tick, interval);
  timer.unref();
  return () => clearInterval(timer);
}

export function publishDirectory({
  dataDir, marketChannel, client, now, monotonicNow, log, schedule = scheduleInterval,
}: DirectoryOptions) {
  const path = join(dataDir, "directory.json");
  const shutdown = new AbortController();
  let refreshing = false;

  async function refresh() {
    if (refreshing || shutdown.signal.aborted) return;
    refreshing = true;
    try {
      const updatedAt = new Date(now()).toISOString();
      const deadline = monotonicNow() + DEADLINE_MS;
      const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(DEADLINE_MS)]);
      const conversations = client(signal);
      const memberIds = new Set<string>();
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await conversations.members({ channel: marketChannel, cursor, limit: 1000 });
        signal.throwIfAborted();
        if (monotonicNow() >= deadline) throw new Error("Slack directory deadline exceeded");
        if (!page.ok || !Array.isArray(page.members) ||
            !page.members.every((member) => typeof member === "string" && member.length > 0)) {
          throw new Error("Slack did not return channel members");
        }
        for (const member of page.members) memberIds.add(member);
        const nextCursor: unknown = page.response_metadata?.next_cursor;
        if (nextCursor !== undefined) {
          if (typeof nextCursor !== "string" || cursors.has(nextCursor)) throw new Error("Invalid Slack directory cursor");
          cursors.add(nextCursor);
        }
        cursor = nextCursor;
      } while (cursor);
      replaceFile(path, JSON.stringify({
        version: 1, updatedAt, channel: marketChannel, memberIds: [...memberIds],
      }), writeFileSync, () => {});
    } catch (error) {
      if (!shutdown.signal.aborted) log("Slack directory refresh failed", error);
    } finally {
      refreshing = false;
    }
  }

  const initial = refresh();
  const cancel = schedule(refresh, REFRESH_MS);
  return {
    initial,
    stop() {
      cancel();
      shutdown.abort();
    },
  };
}
