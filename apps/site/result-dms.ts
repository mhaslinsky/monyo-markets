import { randomUUID } from "node:crypto";
import { getEntry } from "@monyo-markets/contract";
import { actionCsrf, html, page } from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import { readStateRevision } from "./snapshots.ts";

function notificationSettings(userId: string) {
  try {
    const snapshot = readStateRevision();
    if (!snapshot.fallback) {
      const notifications = getEntry(snapshot.value.players, userId)?.notifications;
      return { resultDms: notifications?.resultDms === true, phone: !!notifications?.resultPush?.length };
    }
  } catch {}
  return { resultDms: true, phone: true };
}

export function notificationsOptOutPage(status: number, userId: string, session: string, secret: string): AuthResponse {
  const { resultDms, phone } = notificationSettings(userId);
  const csrf = actionCsrf(secret).token(session);
  const optOut = (action: string, label: string) => html`
    <form method="post" action="${action}">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="requestId" value="${randomUUID()}">
      <button name="enabled" value="off">${label}</button>
    </form>`;
  const dmForm = resultDms ? optOut("/me/notifications", "Turn off Result DMs") : html`<p>Result DMs off.</p>`;
  const pushForm = phone ? optOut("/me/push", "Turn off phone notifications on all devices") : html``;
  const message = status === 403 ? "Join #monyo-markets to see your profile." : "Channel membership unavailable.";
  return {
    status, headers: { "Content-Type": "text/html; charset=utf-8" },
    body: page("Notifications · Monyo Markets", html`<h1>Notifications</h1><p>${message}</p>${dmForm}${pushForm}
      <form method="post" action="/auth/logout"><button>Sign out</button></form>`),
  };
}
