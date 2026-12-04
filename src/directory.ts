import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { webApi } from "@slack/bolt";
import { replaceFile } from "./storage.ts";

const REFRESH_MS = 60_000;
const DEADLINE_MS = 10_000;
const PROFILE_BUDGET_MS = 8_000;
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

function isProfileImageHost(hostname: string): boolean {
  if (hostname === "secure.gravatar.com") return true;
  const suffix = ".slack-edge.com";
  return hostname.endsWith(suffix) && hostname.slice(0, -suffix.length).split(".").every(Boolean);
}

function profileImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const input = value.trim();
  if (!/^https:\/\/[^:/?#@\\\s]+(?:[/?#]|$)/i.test(input)) return null;
  const url = URL.parse(input);
  if (url?.protocol === "https:" && !url.username && !url.password && !url.port &&
      isProfileImageHost(url.hostname)) {
    return url.href;
  }
  return null;
}

function readProfile(result: Awaited<ReturnType<DirectoryClient["info"]>>): Profile | undefined {
  if (!result.ok || !result.user) return;
  const { profile, name } = result.user;
  for (const candidate of [profile?.display_name, profile?.real_name, result.user.real_name, name]) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (trimmed) {
      const displayName = Array.from(trimmed).slice(0, 80).join("").trimEnd();
      return { name: displayName, image: profileImage(profile?.image_72) };
    }
  }
}

function isRateLimited(error: unknown): boolean {
  return error instanceof webApi.WebAPIRateLimitedError ||
    (error instanceof webApi.WebAPIHTTPError && error.statusCode === 429) ||
    (error instanceof webApi.WebAPIPlatformError &&
      (("status" in error.data && error.data.status === 429) ||
        ["429", "ratelimited", "rate_limited"].includes(error.data.error)));
}

async function readMembers(
  slack: DirectoryClient, channel: string, signal: AbortSignal, deadline: number, monotonicNow: () => number,
) {
  const memberIds = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await slack.members({ channel, cursor, limit: 1000 });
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
  return memberIds;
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

  function cachedProfiles(ids: string[]) {
    const profiles: [string, Profile][] = [];
    for (const userId of ids) {
      const cached = cache.get(userId);
      if (cached) profiles.push([userId, cached.profile]);
    }
    return profiles.length ? Object.fromEntries(profiles) : undefined;
  }

  async function loadProfiles(ids: string[]) {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(PROFILE_BUDGET_MS)]);
    const slack = client(signal);
    const pending = ids.values();
    let missingScope = false;
    let rateLimited = false;

    async function worker() {
      while (!missingScope && !rateLimited && !signal.aborted) {
        const next = pending.next();
        if (next.done) return;
        const userId = next.value;
        const cached = cache.get(userId);
        if (!cached || monotonicNow() >= cached.expiresAt) {
          try {
            const found = readProfile(await slack.info({ user: userId }));
            if (found && !signal.aborted) {
              cache.set(userId, { profile: found, expiresAt: monotonicNow() + PROFILE_TTL_MS });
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
            if (isRateLimited(error)) rateLimited = true;
          }
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(ids.length, PROFILE_CONCURRENCY) }, worker));
    if (missingScope) cache.clear();
    return cachedProfiles(ids);
  }

  async function refresh(firstWrite = () => {}) {
    if (refreshing || shutdown.signal.aborted) return;
    refreshing = true;
    try {
      const updatedAt = new Date(now()).toISOString();
      const deadline = monotonicNow() + DEADLINE_MS;
      const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(DEADLINE_MS)]);
      const memberIds = await readMembers(client(signal), marketChannel, signal, deadline, monotonicNow);
      if (shutdown.signal.aborted) return;
      const eligible = new Set(memberIds);
      try {
        for (const playerId of playerIds()) eligible.add(playerId);
      } catch (error) {
        if (!shutdown.signal.aborted) log("Slack directory player IDs failed", error);
      }
      const ids = [...eligible].slice(0, PROFILE_LIMIT);
      const membership = { version: 1, updatedAt, channel: marketChannel, memberIds: [...memberIds] };
      const write = (contents: string) => replaceFile(path, contents, writeFileSync, () => {});
      const published = JSON.stringify({ ...membership, profiles: cachedProfiles(ids) });
      write(published);
      firstWrite();

      try {
        const profiles = await loadProfiles(ids);
        const enriched = JSON.stringify({ ...membership, profiles });
        if (!shutdown.signal.aborted && enriched !== published) write(enriched);
      } catch (error) {
        if (!shutdown.signal.aborted) log("Slack directory profiles failed", error);
      }
    } catch (error) {
      if (!shutdown.signal.aborted) log("Slack directory refresh failed", error);
    } finally {
      refreshing = false;
    }
  }

  const { promise: initial, resolve: firstWrite } = Promise.withResolvers<void>();
  void refresh(firstWrite).finally(firstWrite);
  const cancel = schedule(() => refresh(), REFRESH_MS);
  return {
    initial,
    stop() {
      cancel();
      shutdown.abort();
    },
  };
}
