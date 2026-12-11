import { randomUUID } from "node:crypto";
import { getEntry } from "@monyo-markets/contract";
import { actionCsrf, html, page } from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import { readStateRevision } from "./snapshots.ts";

function resultDmsMayBeOn(userId: string) {
  try {
    const snapshot = readStateRevision();
    return snapshot.fallback || getEntry(snapshot.value.players, userId)?.notifications?.resultDms === true;
  } catch {
    return true;
  }
}

export function resultDmsOptOutPage(status: number, userId: string, session: string, secret: string): AuthResponse {
  const form = resultDmsMayBeOn(userId) ? html`
    <form method="post" action="/me/notifications">
      <input type="hidden" name="csrf" value="${actionCsrf(secret).token(session)}">
      <input type="hidden" name="requestId" value="${randomUUID()}">
      <button name="enabled" value="off">Turn off Result DMs</button>
    </form>` : html`<p>Result DMs off.</p>`;
  const message = status === 403 ? "Join #monyo-markets to see your profile." : "Channel membership unavailable.";
  return {
    status, headers: { "Content-Type": "text/html; charset=utf-8" },
    body: page("Result DMs · Monyo Markets", html`<h1>Result DMs</h1><p>${message}</p>${form}
      <form method="post" action="/auth/logout"><button>Sign out</button></form>`),
  };
}
