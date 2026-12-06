import { isAnnouncementId } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { createActionForm } from "./balance-probe.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { ANNOUNCEMENT_COOKIE } from "./site-auth.ts";
import { cookie } from "./site-cookies.ts";
import type { siteConfig } from "./site-config.ts";

const cookieAge = 30 * 24 * 60 * 60;
type DismissRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method?: string };

export function createAnnouncementDismiss(
  config: Pick<ReturnType<typeof siteConfig>, "origin" | "secret">, readState: () => State,
) {
  const actionForm = createActionForm(config);
  return async (request: DismissRequest, session: string): Promise<AuthResponse> => {
    if (request.method !== "POST") return { status: 405, body: "", headers: { Allow: "POST" } };
    const fields = await actionForm.read(request, session);
    if (!(fields instanceof Map)) return fields;
    const id = fields.get("id");
    if (fields.size !== 2 || !isAnnouncementId(id)) return { status: 400, body: "", headers: {} };
    const headers: AuthResponse["headers"] = { Location: `${config.origin}/` };
    if (readState().announcement?.id === id) {
      headers["Set-Cookie"] = cookie(ANNOUNCEMENT_COOKIE, id, cookieAge);
    }
    return { status: 303, body: "", headers };
  };
}
