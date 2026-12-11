import type { ResultPushSubscription } from "@monyo-markets/contract";
import { sendNotification } from "web-push";

export type SendResultPush = (subscription: ResultPushSubscription, payload: { body: string; url: string }) => Promise<unknown>;

export function resultPushSender(env: NodeJS.ProcessEnv): SendResultPush | undefined {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return;

  return (subscription, payload) => sendNotification(subscription, JSON.stringify(payload), {
    vapidDetails: { publicKey, privateKey, subject }, TTL: 86_400, timeout: 5_000,
  });
}
