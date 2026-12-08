import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { webApi } from "@slack/bolt";
import { replaceFile } from "../storage/index.ts";

const REFRESH_MS = 60_000;
const DEADLINE_MS = 10_000;
const PROFILE_BUDGET_MS = 8_000;
const PROFILE_TTL_MS = 3_600_000;
const PROFILE_LIMIT = 500;
const PROFILE_CONCURRENCY = 8;

type DirectoryClient = Pick<webApi.WebClient["conversations"], "members"> &
  Pick<webApi.WebClient["users"], "info">;
type Profile = { name: string; image: string | null };
type SlackProfile = { profile: Profile; names: string[] };
type CachedProfile = SlackProfile & { expiresAt: number };
type PublishedMembership = {
  updatedAt: string;
  memberIds: string[];
  profileIds: string[];
};
type ProfileFailure = "missing_scope" | "lookup_failed";

const PROFILE_FAILURE_MESSAGES: Record<ProfileFailure, string> = {
  missing_scope: "Slack users.info missing_scope",
  lookup_failed: "Slack users.info lookup failed",
};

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

function readProfile(result: Awaited<ReturnType<DirectoryClient["info"]>>): SlackProfile | undefined {
  if (!result.ok || !result.user) return;
  const { profile, name } = result.user;
  const names = [profile?.display_name, profile?.real_name, result.user.real_name, name]
    .flatMap((candidate) => typeof candidate === "string" && candidate.trim() ? [candidate.trim()] : []);
  if (!names.length) return;
  return {
    profile: { name: Array.from(names[0]).slice(0, 80).join("").trimEnd(), image: profileImage(profile?.image_72) },
    names: names.map((candidate) => candidate.toLowerCase()),
  };
}

function isRateLimited(error: unknown): boolean {
  return error instanceof webApi.WebAPIRateLimitedError ||
    (error instanceof Error && error.message.startsWith("Retry header did not contain a valid timeout (url: ")) ||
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
  const nextProfileLog = new Map<ProfileFailure, number>();
  let refreshingMembers = false;
  let enrichingProfiles = false;
  let latestMembership: PublishedMembership | undefined;
  let publishedContents: string | undefined;

  function logProfileFailure(failure: ProfileFailure, error: unknown) {
    if (shutdown.signal.aborted) return;
    const time = monotonicNow();
    const nextLog = nextProfileLog.get(failure);
    if (nextLog !== undefined && time < nextLog) return;
    nextProfileLog.set(failure, time + PROFILE_TTL_MS);
    log(PROFILE_FAILURE_MESSAGES[failure], error);
  }

  function cachedProfiles(ids: string[]) {
    const profiles: [string, Profile][] = [];
    for (const userId of ids) {
      const cached = cache.get(userId);
      if (cached) profiles.push([userId, cached.profile]);
    }
    return profiles.length ? Object.fromEntries(profiles) : undefined;
  }

  function findUserByName(name: string): string | undefined {
    const normalized = name.toLowerCase();
    let match: string | undefined;
    for (const userId of latestMembership?.profileIds ?? []) {
      if (!cache.get(userId)?.names.includes(normalized)) continue;
      if (match !== undefined) return undefined;
      match = userId;
    }
    return match;
  }

  function writeMembership(membership: PublishedMembership, force = false) {
    const { updatedAt, memberIds, profileIds } = membership;
    const contents = JSON.stringify({
      version: 1, updatedAt, channel: marketChannel, memberIds, profiles: cachedProfiles(profileIds),
    });
    if (!force && (shutdown.signal.aborted || latestMembership !== membership || contents === publishedContents)) return;
    replaceFile(path, contents, writeFileSync, () => {});
    publishedContents = contents;
  }

  function publishMembership(membership: PublishedMembership) {
    latestMembership = undefined;
    writeMembership(membership, true);
    latestMembership = membership;
  }

  async function loadProfiles(ids: string[]) {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(PROFILE_BUDGET_MS)]);
    const slack = client(signal);
    const pending = ids.values();
    const foundProfiles = new Map<string, CachedProfile>();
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
              foundProfiles.set(userId, { ...found, expiresAt: monotonicNow() + PROFILE_TTL_MS });
            }
          } catch (error) {
            if (error instanceof webApi.WebAPIPlatformError && error.data.error === "missing_scope") {
              missingScope = true;
              logProfileFailure("missing_scope", error);
            } else {
              logProfileFailure("lookup_failed", error);
            }
            if (isRateLimited(error)) rateLimited = true;
          }
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(ids.length, PROFILE_CONCURRENCY) }, worker));
    if (shutdown.signal.aborted) return;
    if (missingScope) cache.clear();
    else for (const [userId, cached] of foundProfiles) cache.set(userId, cached);
  }

  async function enrich(ids: string[]) {
    if (enrichingProfiles || shutdown.signal.aborted) return;
    enrichingProfiles = true;
    try {
      await loadProfiles(ids);
      const membership = latestMembership;
      if (membership) writeMembership(membership);
    } catch (error) {
      if (!shutdown.signal.aborted) log("Slack directory profiles failed", error);
    } finally {
      enrichingProfiles = false;
    }
  }

  async function refresh() {
    if (refreshingMembers || shutdown.signal.aborted) return;
    refreshingMembers = true;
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
      const membership = { updatedAt, memberIds: [...memberIds], profileIds: [...eligible].slice(0, PROFILE_LIMIT) };
      publishMembership(membership);
      void enrich(membership.profileIds);
    } catch (error) {
      if (!shutdown.signal.aborted) log("Slack directory refresh failed", error);
    } finally {
      refreshingMembers = false;
    }
  }

  const initial = refresh();
  const cancel = schedule(refresh, REFRESH_MS);
  return {
    initial,
    findUserByName,
    stop() {
      cancel();
      shutdown.abort();
    },
  };
}
