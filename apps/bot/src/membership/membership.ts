import type { webApi } from "@slack/bolt";

type Conversations = Pick<webApi.WebClient["conversations"], "members">;
type LocalMember = (actorId: string) => "member" | "absent" | "unavailable";
type MembershipOptions = {
  marketChannel: string;
  isAdmin: (actorId: string) => boolean;
  monotonicNow: () => number;
  schedule: (expire: () => void, delay: number) => ReturnType<typeof setTimeout> | undefined;
  log: (message: string, error: unknown) => void;
} & ({ conversations: Conversations; websiteConversations?: (signal: AbortSignal) => Conversations }
  | { localMember: LocalMember });

const CACHE_MS = 60_000;
const INTERACTION_DEADLINE_MS = 2_000;
const STARTUP_DEADLINE_MS = 10_000;
const WEBSITE_REFRESH_DEADLINE_MS = 10_000;
const unavailable = "Couldn't check channel membership. Try again.";

export function channelMembership(options: MembershipOptions) {
  const { marketChannel, isAdmin, monotonicNow, schedule, log } = options;
  const join = `Join <#${marketChannel}> to play.`;
  if ("localMember" in options) {
    const { localMember } = options;
    return {
      async refusal(actorId: string) {
        if (isAdmin(actorId)) return;
        const member = localMember(actorId);
        if (member === "unavailable") return unavailable;
        if (member === "absent") return join;
      },
      async verify() {},
      async checkMember(actorId: string) { return localMember(actorId); },
      isActiveMember: (actorId: string) => localMember(actorId) === "member",
    };
  }
  const { conversations, websiteConversations = () => conversations } = options;
  let cache: { members: Set<string>; expiresAt: number } | undefined;
  let slackCache: typeof cache;

  async function readMembers(client = conversations, signal?: AbortSignal) {
    const members = new Set<string>();
    let cursor: string | undefined;
    do {
      signal?.throwIfAborted();
      const page = await client.members({ channel: marketChannel, cursor, limit: 1000 });
      if (!page.ok || !Array.isArray(page.members)) {
        throw new Error(page.error ?? "Slack did not return channel members");
      }
      for (const member of page.members) members.add(member);
      cursor = page.response_metadata?.next_cursor;
    } while (cursor);
    return members;
  }

  function freshCache() {
    return cache && monotonicNow() < cache.expiresAt ? cache.members : undefined;
  }

  async function within<TValue>(lookup: () => Promise<TValue>, deadlineMs: number, onTimeout?: () => void) {
    const startedAt = monotonicNow();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      function timeout(): Error {
        onTimeout?.();
        return new Error("Slack channel membership deadline exceeded");
      }
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = schedule(() => reject(timeout()), deadlineMs);
      });
      const result = await Promise.race([lookup(), deadline]);
      if (monotonicNow() >= startedAt + deadlineMs) throw timeout();
      return result;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function members(deadlineMs: number, lookup = readMembers, onTimeout?: () => void) {
    const expiresAt = monotonicNow() + CACHE_MS;
    const members = await within(lookup, deadlineMs, onTimeout);
    if (!cache || expiresAt >= cache.expiresAt) cache = { members, expiresAt };
    if (lookup === readMembers && (!slackCache || expiresAt >= slackCache.expiresAt)) slackCache = { members, expiresAt };
    return members;
  }

  async function refusal(actorId: string, opening = false, deadlineMs = INTERACTION_DEADLINE_MS) {
    if (isAdmin(actorId)) return;
    const cached = freshCache();
    if (cached) return cached.has(actorId) ? undefined : join;
    if (opening) return;

    try {
      if (!(await members(deadlineMs)).has(actorId)) return join;
    } catch (error) {
      log("Slack channel membership read failed", error);
      return unavailable;
    }
  }

  let pendingCheck: Promise<Set<string>> | undefined;
  async function checkMember(actorId: string): Promise<"member" | "absent" | "unavailable"> {
    try {
      const members = freshCache() ?? await (pendingCheck ??= startProbe());
      return members.has(actorId) ? "member" : "absent";
    } catch {
      return "unavailable";
    }
  }

  function startProbe() {
    const controller = new AbortController();
    const { signal } = controller;
    const refresh = members(WEBSITE_REFRESH_DEADLINE_MS, () =>
      readMembers(websiteConversations(signal), signal), () => controller.abort()).catch((error: unknown) => {
      log("Slack channel membership read failed", error);
      throw error;
    }).finally(() => { pendingCheck = undefined; });
    return within(() => refresh, INTERACTION_DEADLINE_MS);
  }

  async function verify() {
    try {
      await members(STARTUP_DEADLINE_MS);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Slack channel membership initialization failed: ${detail}. Add groups:read and channels:read, then reinstall the bot and invite the bot to the channel.`, { cause });
    }
  }

  function isActiveMember(actorId: string): boolean {
    return !!slackCache && monotonicNow() < slackCache.expiresAt && slackCache.members.has(actorId);
  }

  return { refusal, verify, checkMember, isActiveMember };
}
