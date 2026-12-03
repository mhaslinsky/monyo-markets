import type { webApi } from "@slack/bolt";

type MembershipOptions = {
  conversations: Pick<webApi.WebClient["conversations"], "members">;
  marketChannel: string;
  adminIds: readonly string[];
  now: () => number;
  log: (message: string, error: unknown) => void;
};

const CACHE_MS = 60_000;

export function channelMembership({ conversations, marketChannel, adminIds, now, log }: MembershipOptions) {
  let cache: { members: Set<string>; expiresAt: number } | undefined;
  let pending: Promise<Set<string>> | undefined;

  async function readMembers() {
    const expiresAt = now() + CACHE_MS;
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
    cache = { members, expiresAt };
    return members;
  }

  function members() {
    if (cache && now() < cache.expiresAt) return Promise.resolve(cache.members);
    pending ??= readMembers().finally(() => { pending = undefined; });
    return pending;
  }

  async function refusal(actorId: string) {
    if (adminIds.includes(actorId)) return;
    try {
      if (!(await members()).has(actorId)) return `Join <#${marketChannel}> to play.`;
    } catch (error) {
      log("Slack channel membership read failed", error);
      return "Couldn't check channel membership. Try again.";
    }
  }

  async function verify() {
    try {
      await members();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Slack channel membership initialization failed: ${detail}. Add groups:read and channels:read, then reinstall the bot.`, { cause });
    }
  }

  return { refusal, verify };
}
