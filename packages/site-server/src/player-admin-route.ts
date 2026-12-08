import { randomUUID } from "node:crypto";
import { AUDIT_REASON_LIMIT, getEntry, isAdminId } from "@monyo-markets/contract";
import type { SitePlayerAction, State } from "@monyo-markets/contract";
import { actionThrottle, redirectAfterActionWrite, signedAction } from "./actions.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { PLAYER_ADMIN_COOKIE } from "./site-auth.ts";
import { signedCookies } from "./site-cookies.ts";
import { html, page } from "./site-html.ts";

export const adminPlayerPath = (playerId: string) => `/admin/players/${encodeURIComponent(playerId)}`;

const receiptSeconds = 300;
const reply = (status: number, headers: AuthResponse["headers"] = {}, body = ""): AuthResponse => ({ status, headers, body });

type Config = Pick<ReturnType<typeof siteConfig>, "action" | "origin" | "secret">;
type FormRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method: string };
type Viewer = { session: string; userId: string; playerId: string; knownMember?: boolean };
type Snapshot = { value: State; fallback: boolean };
type Receipt = { change: SitePlayerAction; requestId: string };

export function playerAdminRefusal(snapshot: Snapshot, userId: string) {
  if (snapshot.fallback) return reply(503);
  if (snapshot.value.admins?.includes(userId)) return;
  return reply(403, { "Content-Type": "text/html; charset=utf-8" }, page("Monyo Markets", html`
    <p>Admin access required.</p>
    <p><a href="/">Back to markets</a></p>
    <form method="post" action="/auth/logout"><button>Sign out</button></form>`));
}

function parseChange(fields: Map<string, string>, playerId: string, state: State): SitePlayerAction | undefined {
  const kind = fields.get("kind");
  const reason = fields.get("reason")?.trim();
  if (!reason || reason.length > AUDIT_REASON_LIMIT || /\p{Cc}/u.test(reason)) return;
  if (kind === "setAdmin" || kind === "setModerator") {
    const enabled = fields.get("enabled");
    if (fields.size === 4 && (enabled === "true" || enabled === "false")) {
      return { kind, userId: playerId, enabled: enabled === "true", reason };
    }
    return;
  }
  const player = getEntry(state.players, playerId);
  if (!player) return;
  if ((kind === "undoBankruptcy" || kind === "resetPlayer") && fields.size === 3) return { kind, playerId, reason };
  if (kind === "adjustBalance" && fields.size === 5) {
    const rawAmount = fields.get("amount");
    const direction = fields.get("direction");
    if (!rawAmount || !/^\d+$/.test(rawAmount) || (direction !== "grant" && direction !== "deduct")) return;
    const amount = Number(rawAmount);
    const delta = direction === "grant" ? amount : -amount;
    if (amount > 0 && Number.isSafeInteger(amount) && Number.isSafeInteger(player.balance + delta)) {
      return { kind, playerId, delta, expectedBalance: player.balance, reason };
    }
  }
}

export function createPlayerAdminRoute(config: Config, read: (force?: boolean) => Snapshot, now: () => number, fetchAction = fetch) {
  const post = config.action && signedAction(config.action, now, fetchAction);
  const form = createActionForm(config, 8192);
  const receipts = signedCookies(config.secret, now);
  const throttle = actionThrottle(now);

  function receipt(viewer: Viewer, value: string | undefined) {
    const data = receipts.verify(PLAYER_ADMIN_COOKIE, value, receiptSeconds);
    if (data?.owner === form.token(viewer.session) && data.playerId === viewer.playerId && data.userId === viewer.userId) return data;
  }

  function panel(viewer: Viewer, value: string | undefined) {
    const data = receipt(viewer, value);
    if (typeof data?.notice === "string") return { notice: data.notice };
    if (!value || !data?.pending) return;
    const { change } = data.pending as Receipt;
    const balance = change.kind === "adjustBalance"
      ? { before: change.expectedBalance, after: change.expectedBalance + change.delta } : undefined;
    return { pending: { change, balance, proof: value } };
  }

  async function submit(request: FormRequest, viewer: Viewer | null): Promise<AuthResponse> {
    if (!viewer) return reply(401);
    if (request.method !== "POST") return reply(405, { Allow: "POST" });
    const snapshot = read();
    const refusal = playerAdminRefusal(snapshot, viewer.userId);
    if (refusal) return refusal;
    if (!post || !isAdminId(viewer.playerId) || viewer.playerId.length > 32) return reply(404);
    if (!viewer.knownMember && !getEntry(snapshot.value.players, viewer.playerId) &&
        !snapshot.value.admins?.includes(viewer.playerId) && !snapshot.value.moderators?.includes(viewer.playerId)) return reply(404);
    const fields = await form.read(request, viewer.session);
    if (!(fields instanceof Map)) return fields;
    const location = adminPlayerPath(viewer.playerId);
    const clear = () => receipts.clear(PLAYER_ADMIN_COOKIE, location);
    const sign = (data: object) => receipts.sign(PLAYER_ADMIN_COOKIE, {
      ...data, owner: form.token(viewer.session), userId: viewer.userId, playerId: viewer.playerId,
    }, receiptSeconds, location);
    const redirect = (data: object) => reply(303, { Location: location, "Set-Cookie": sign(data) });
    if (fields.get("kind") === "cancel" && fields.size === 2) {
      return reply(303, { Location: location, "Set-Cookie": clear() });
    }

    const proof = fields.get("confirmation");
    if (proof === undefined) {
      const change = parseChange(fields, viewer.playerId, snapshot.value);
      return change ? redirect({ pending: { change, requestId: randomUUID() } }) : reply(400);
    }
    if (fields.size !== 2) return reply(400);
    const pending = receipt(viewer, proof)?.pending as Receipt | undefined;
    if (!pending) return reply(403);
    if (throttle(viewer.userId)) return redirect({ notice: "Too many attempts. Try again shortly." });

    try {
      const response = await post({ ...pending.change, actorId: viewer.userId, requestId: pending.requestId }, AbortSignal.timeout(16_000));
      const result = await response.json();
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        return redirect({ notice: result.text });
      }
      if (response.ok && result?.kind === "updated" && Number.isSafeInteger(result.revision) && result.revision >= 0) {
        const redirected = await redirectAfterActionWrite(result.revision, read, notice => sign({ notice }), { location });
        redirected.headers["Set-Cookie"] ??= clear();
        return redirected;
      }
    } catch {
      return redirect({ notice: "Player update unconfirmed." });
    }
    return redirect({ notice: "Player update unconfirmed." });
  }

  return { submit, panel, csrf: form.token };
}
