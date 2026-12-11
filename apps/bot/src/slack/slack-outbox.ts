import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { webApi } from "@slack/bolt";

export function slackOutbox(dataDir: string, now: () => number) {
  const path = join(dataDir, "slack-outbox.jsonl");
  let lastMicros = 0;

  function append(method: string, target: { channel?: string; user?: string }, text = "") {
    const time = now();
    appendFileSync(path, JSON.stringify({ at: new Date(time).toISOString(), method, ...target, text }) + "\n",
      { mode: 0o600 });
    lastMicros = Math.max(time * 1000, lastMicros + 1);
    return `${Math.floor(lastMicros / 1_000_000)}.${String(lastMicros % 1_000_000).padStart(6, "0")}`;
  }

  function message(method: string, request: { channel: string; text?: string; ts?: string }) {
    const ts = append(method, { channel: request.channel }, request.text);
    return { ok: true, channel: request.channel, ts: request.ts ?? ts };
  }

  return {
    chat: {
      postMessage: async (request) => message("chat.postMessage", request),
      update: async (request) => message("chat.update", request),
      postEphemeral: async (request) => {
        const { channel, user } = request;
        const messageTs = append("chat.postEphemeral", { channel, user }, "text" in request ? request.text : undefined);
        return { ok: true, channel, message_ts: messageTs };
      },
    },
    conversations: {
      open: async (request) => {
        const user = "users" in request ? request.users : undefined;
        const channel = "channel" in request ? request.channel : `DLOCAL${user}`;
        append("conversations.open", user ? { user } : { channel });
        return { ok: true, channel: { id: channel } };
      },
    },
    views: {
      open: async ({ view }) => {
        append("views.open", {}, "title" in view ? view.title.text : undefined);
        return { ok: true };
      },
      update: async ({ view }) => {
        append("views.update", {}, "title" in view ? view.title.text : undefined);
        return { ok: true };
      },
    },
  } satisfies {
    chat: Pick<webApi.WebClient["chat"], "postMessage" | "update" | "postEphemeral">;
    conversations: Pick<webApi.WebClient["conversations"], "open">;
    views: Pick<webApi.WebClient["views"], "open" | "update">;
  };
}
