import type { webApi } from "@slack/bolt";

type MembershipOptions = {
  conversations: Pick<webApi.WebClient["conversations"], "members">;
  marketChannel: string;
  isAdmin: (actorId: string) => boolean;
  monotonicNow: () => number;
  schedule: (expire: () => void, delay: number) => ReturnType<typeof setTimeout> | undefined;
  log: (message: string, error: unknown) => void;
};

const CACHE_MS = 60_000;
const INTERACTION_DEADLINE_MS = 2_000;
const STARTUP_DEADLINE_MS = 10_000;
const unavailable = "Couldn't check channel membership. Try again.";

export function channelMembership({ conversations, marketChannel, isAdmin, monotonicNow, schedule, log }: MembershipOptions) {
  let cache: { members: Set<string>; expiresAt: number } | undefined;

  async function readMembers() {
    const members = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await conversations.members({ channel: marketChannel, cursor, limit: 1000 });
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

  async function members(deadlineMs: number, lookup = readMembers) {
    const startedAt = monotonicNow();
    const expiresAt = startedAt + CACHE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = schedule(() => reject(new Error("Slack channel membership deadline exceeded")), deadlineMs);
      });
      const members = await Promise.race([lookup(), deadline]);
      if (monotonicNow() >= startedAt + deadlineMs) throw new Error("Slack channel membership deadline exceeded");
      if (!cache || expiresAt >= cache.expiresAt) cache = { members, expiresAt };
      return members;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function refusal(actorId: string, opening = false) {
    if (isAdmin(actorId)) return;
    const join = `Join <#${marketChannel}> to play.`;
    const cached = freshCache();
    if (cached) return cached.has(actorId) ? undefined : join;
    if (opening) return;

    try {
      if (!(await members(INTERACTION_DEADLINE_MS)).has(actorId)) return join;
    } catch (error) {
      log("Slack channel membership read failed", error);
      return unavailable;
    }
  }

  let pendingCheck: Promise<Set<string>> | undefined;
  async function checkMember(actorId: string): Promise<"member" | "absent" | "unavailable"> {
    try {
      const members = freshCache() ?? await (pendingCheck ??= refresh());
      return members.has(actorId) ? "member" : "absent";
    } catch {
      return "unavailable";
    }
  }

  async function refresh() {
    try {
      return await members(INTERACTION_DEADLINE_MS, () =>
        readMembers().finally(() => { pendingCheck = undefined; }));
    } catch (error) {
      log("Slack channel membership read failed", error);
      throw error;
    }
  }

  async function verify() {
    try {
      await members(STARTUP_DEADLINE_MS);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Slack channel membership initialization failed: ${detail}. Add groups:read and channels:read, then reinstall the bot and invite the bot to the channel.`, { cause });
    }
  }

  return { refusal, verify, checkMember };
}
