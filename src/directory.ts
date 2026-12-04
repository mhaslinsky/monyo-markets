import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { webApi } from "@slack/bolt";
import { replaceFile } from "./storage.ts";

const REFRESH_MS = 60_000;
const DEADLINE_MS = 10_000;
const PROFILE_TTL_MS = 3_600_000;
const PROFILE_LIMIT = 500;
const PROFILE_CONCURRENCY = 8;

type DirectoryClient = Pick<webApi.WebClient["conversations"], "members"> &
  Pick<webApi.WebClient["users"], "info">;
type Profile = { name: string; image: string | null };
type CachedProfile = { profile: Profile; expiresAt: number };

type DirectoryOptions = {
  dataDir: string;
  marketChannel: string;
  client: (signal: AbortSignal) => DirectoryClient;
  playerIds: () => string[];
  now: () => number;
  monotonicNow: () => number;
  log: (message: string, error: unknown) => void;
  schedule?: (tick: () => Promise<void>, interval: number) => () => void;
};

function profileImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = URL.parse(value);
  if (url?.protocol === "https:" &&
      (url.hostname.endsWith(".slack-edge.com") || url.hostname === "secure.gravatar.com")) {
    return value;
  }
  return null;
}

function readProfile(result: Awaited<ReturnType<DirectoryClient["info"]>>): Profile | undefined {
  if (!result.ok || !result.user) return;
  const { profile, name } = result.user;
  for (const candidate of [profile?.display_name, profile?.real_name, name]) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (trimmed) {
      const displayName = Array.from(trimmed).slice(0, 80).join("").trimEnd();
      return { name: displayName, image: profileImage(profile?.image_72) };
    }
  }
}

function scheduleInterval(tick: () => Promise<void>, interval: number) {
  const timer = setInterval(tick, interval);
  timer.unref();
  return () => clearInterval(timer);
}

export function publishDirectory({
  dataDir, marketChannel, client, playerIds, now, monotonicNow, log, schedule = scheduleInterval,
}: DirectoryOptions) {
  const path = join(dataDir, "directory.json");
  const shutdown = new AbortController();
  const cache = new Map<string, CachedProfile>();
  let nextScopeLog = -Infinity;
  let refreshing = false;

  async function loadProfiles(slack: DirectoryClient, ids: string[], signal: AbortSignal) {
    const profiles = new Map<string, Profile>();
    const pending = ids.values();
    let missingScope = false;

    async function worker() {
      while (!missingScope) {
        const next = pending.next();
        if (next.done) return;
        const userId = next.value;
        const cached = cache.get(userId);
        let profile = cached?.profile;
        if (!signal.aborted && (!cached || monotonicNow() >= cached.expiresAt)) {
          try {
            const found = readProfile(await slack.info({ user: userId }));
            if (found && !signal.aborted) {
              profile = found;
              cache.set(userId, { profile, expiresAt: monotonicNow() + PROFILE_TTL_MS });
            }
          } catch (error) {
            if (error instanceof webApi.WebAPIPlatformError && error.data.error === "missing_scope") {
              missingScope = true;
              const time = monotonicNow();
              if (time >= nextScopeLog) {
                nextScopeLog = time + PROFILE_TTL_MS;
                log("Slack users.info missing_scope", error);
              }
            }
          }
        }
        if (profile) profiles.set(userId, profile);
      }
    }

    await Promise.all(Array.from({ length: Math.min(ids.length, PROFILE_CONCURRENCY) }, worker));
    if (!missingScope && profiles.size) return Object.fromEntries(profiles);
  }

  async function refresh() {
    if (refreshing || shutdown.signal.aborted) return;
    refreshing = true;
    try {
      const updatedAt = new Date(now()).toISOString();
      const deadline = monotonicNow() + DEADLINE_MS;
      const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(DEADLINE_MS)]);
      const slack = client(signal);
      const memberIds = new Set<string>();
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await slack.members({ channel: marketChannel, cursor, limit: 1000 });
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
      let profiles: Record<string, Profile> | undefined;
      try {
        const ids = [...new Set([...memberIds, ...playerIds()])].slice(0, PROFILE_LIMIT);
        profiles = await loadProfiles(slack, ids, signal);
      } catch (error) {
        if (!shutdown.signal.aborted) log("Slack directory profiles failed", error);
      }
      if (shutdown.signal.aborted) return;
      replaceFile(path, JSON.stringify({
        version: 1, updatedAt, channel: marketChannel, memberIds: [...memberIds], profiles,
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
