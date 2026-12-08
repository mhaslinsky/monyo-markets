import { randomUUID } from "node:crypto";
import { isMarketId } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { actionThrottle, redirectAfterActionWrite, signedAction } from "./actions.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { BANKRUPTCY_COOKIE } from "./site-auth.ts";
import { signedCookies } from "./site-cookies.ts";

export const BANKRUPTCY_PATH = "/me/reset";
const location = "/me#bankruptcy";
const receiptSeconds = 300;
const reply = (status: number, headers: AuthResponse["headers"] = {}): AuthResponse => ({ status, headers, body: "" });

type Config = Pick<ReturnType<typeof siteConfig>, "action" | "origin" | "secret">;
type FormRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method: string };
type Viewer = { session: string; userId: string };
export type BankruptcyPanel = { notice: string } | { proof: string };

export function createBankruptcyRoute(config: Config, read: (force?: boolean) => { value: State; fallback: boolean },
  now: () => number, fetchAction = fetch) {
  const post = config.action && signedAction(config.action, now, fetchAction);
  const form = createActionForm(config);
  const receipts = signedCookies(config.secret, now);
  const throttle = actionThrottle(now);

  function receipt(viewer: Viewer, value: string | undefined) {
    const data = receipts.verify(BANKRUPTCY_COOKIE, value, receiptSeconds);
    if (data?.owner === form.token(viewer.session) && data.userId === viewer.userId) return data;
  }

  function panel(viewer: Viewer, value: string | undefined): BankruptcyPanel | undefined {
    const data = receipt(viewer, value);
    if (typeof data?.notice === "string") return { notice: data.notice };
    if (value && typeof data?.requestId === "string" && isMarketId(data.requestId)) return { proof: value };
  }

  async function submit(request: FormRequest, viewer: Viewer): Promise<AuthResponse> {
    if (!post) return reply(404);
    if (request.method !== "POST") return reply(405, { Allow: "POST" });
    const fields = await form.read(request, viewer.session);
    if (!(fields instanceof Map)) return fields;
    const sign = (data: object) => receipts.sign(BANKRUPTCY_COOKIE,
      { ...data, owner: form.token(viewer.session), userId: viewer.userId }, receiptSeconds, "/me");
    const redirect = (data: object) => reply(303, { Location: location, "Set-Cookie": sign(data) });
    if (fields.size === 1) return redirect({ requestId: randomUUID() });
    if (fields.size !== 2) return reply(400);
    if (fields.get("cancel") === "yes") {
      return reply(303, { Location: location, "Set-Cookie": receipts.clear(BANKRUPTCY_COOKIE, "/me") });
    }
    if (!fields.has("confirmation")) return reply(400);
    const requestId = receipt(viewer, fields.get("confirmation"))?.requestId;
    if (typeof requestId !== "string" || !isMarketId(requestId)) return reply(403);
    if (throttle(viewer.userId)) return redirect({ notice: "Too many attempts. Try again shortly." });

    try {
      const response = await post({ kind: "bankrupt", actorId: viewer.userId, requestId }, AbortSignal.timeout(16_000));
      const result = await response.json();
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        return redirect({ notice: result.text });
      }
      if (response.ok && result?.kind === "updated" && typeof result.announcementFailed === "boolean" &&
          Number.isSafeInteger(result.revision) && result.revision >= 0 && Number.isSafeInteger(result.balance)) {
        const notice = result.announcementFailed ? "Balance reset. Slack update failed." : `Balance reset to ${result.balance} credits.`;
        const redirected = await redirectAfterActionWrite(result.revision, read,
          pending => sign({ notice: `${notice} ${pending}` }), { location });
        redirected.headers["Set-Cookie"] ??= sign({ notice });
        return redirected;
      }
    } catch {
      return redirect({ notice: "Balance reset unconfirmed." });
    }
    return redirect({ notice: "Balance reset unconfirmed." });
  }

  return { submit, panel, csrf: form.token };
}
