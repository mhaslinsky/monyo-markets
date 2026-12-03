import type { webApi } from "@slack/bolt";

type MembershipOptions = {
  conversations: Pick<webApi.WebClient["conversations"], "members">;
  marketChannel: string;
  adminIds: readonly string[];
  now: () => number;
  schedule: typeof setTimeout;
  log: (message: string, error: unknown) => void;
};

const CACHE_MS = 60_000;
const SUBMISSION_DEADLINE_MS = 2_000;
const unavailable = "Couldn't check channel membership. Try again.";
type Check = "full" | "opening" | "submission";

export function channelMembership({ conversations, marketChannel, adminIds, now, schedule, log }: MembershipOptions) {
  let cache: { members: Set<string>; expiresAt: number } | undefined;
  let pending: { expiresAt: number; result: Promise<Set<string>> } | undefined;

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
    return cache && now() < cache.expiresAt ? cache.members : undefined;
  }

  function members() {
    const cached = freshCache();
    if (cached) return Promise.resolve(cached);
    const startedAt = now();
    if (pending && startedAt < pending.expiresAt) return pending.result;

    const expiresAt = startedAt + CACHE_MS;
    const result = readMembers().then((members) => {
      if (pending?.result === result) cache = { members, expiresAt };
      return members;
    }).finally(() => {
      if (pending?.result === result) pending = undefined;
    });
    pending = { expiresAt, result };
    return result;
  }

  async function beforeDeadline(read: Promise<Set<string>>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = schedule(() => reject(new Error("Slack channel membership deadline exceeded")), SUBMISSION_DEADLINE_MS);
      });
      return await Promise.race([read, deadline]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  function logFailure(error: unknown) {
    log("Slack channel membership read failed", error);
  }

  async function refusal(actorId: string, check: Check = "full") {
    if (adminIds.includes(actorId)) return;
    const join = `Join <#${marketChannel}> to play.`;
    const cached = freshCache();
    if (cached) return cached.has(actorId) ? undefined : join;

    if (check === "opening") {
      setImmediate(() => { void members().catch(logFailure); });
      return;
    }

    try {
      const read = members();
      const verified = check === "submission" ? await beforeDeadline(read) : await read;
      if (!verified.has(actorId)) return join;
    } catch (error) {
      logFailure(error);
      return unavailable;
    }
  }

  async function verify() {
    try {
      await members();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Slack channel membership initialization failed: ${detail}. Add groups:read and channels:read, then reinstall the bot and invite the bot to the channel.`, { cause });
    }
  }

  return { refusal, verify };
}
