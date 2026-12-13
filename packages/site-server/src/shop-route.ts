import { canSeeCosmetics, isMarketId, isShopItemId, isShopPrice, isShopSlot } from "@monyo-markets/contract";
import type { ShopAction, State } from "@monyo-markets/contract";
import { actionThrottle, signedAction } from "./actions.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";

export const SHOP_PATH = "/me/shop";
// Equips spend nothing, so trying items on gets more room than buys.
const EQUIP_LIMIT = 60;
type Config = Pick<ReturnType<typeof siteConfig>, "action" | "origin" | "secret">;
type FormRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method: string };

function shopAction(fields: Map<string, string>): ShopAction | undefined {
  if (fields.size !== 5) return;
  const kind = fields.get("kind");
  const itemId = fields.get("itemId");
  if (kind === "shopBuy") {
    const price = fields.get("expectedPrice");
    const expectedPrice = Number(price);
    if (isShopItemId(itemId) && isShopPrice(expectedPrice) && String(expectedPrice) === price) {
      return { kind, itemId, expectedPrice };
    }
  }
  if (kind === "equip") {
    const slot = fields.get("slot");
    if (isShopSlot(slot) && (itemId === "" || isShopItemId(itemId))) {
      return { kind, slot, itemId: itemId === "" ? null : itemId };
    }
  }
}

export function createShopRoute(config: Config, read: (force?: boolean) => { value: State; fallback: boolean }, now: () => number, fetchAction = fetch) {
  const form = createActionForm(config);
  const post = config.action && signedAction(config.action, now, fetchAction);
  const buyThrottle = actionThrottle(now);
  const equipThrottle = actionThrottle(now, EQUIP_LIMIT);
  const reply = (status: number, headers: Record<string, string> = {}, body = "") => ({ status, headers, body });

  async function submit(request: FormRequest, viewer: { session: string; userId: string }) {
    if (request.method !== "POST") return reply(405, { Allow: "POST" });
    try {
      const snapshot = read(true);
      if (snapshot.fallback) return reply(503);
      if (!canSeeCosmetics(snapshot.value, viewer.userId)) {
        return reply(403, { "Content-Type": "text/plain; charset=utf-8" }, "Shop unavailable.");
      }
      if (!post) return reply(404);
      const fields = await form.read(request, viewer.session);
      if (!(fields instanceof Map)) return fields;
      const requestId = fields.get("requestId");
      const action = shopAction(fields);
      if (!requestId || !isMarketId(requestId) || !action) return reply(400);
      const retryAfter = (action.kind === "equip" ? equipThrottle : buyThrottle)(viewer.userId);
      if (retryAfter) return reply(429, { "Retry-After": String(retryAfter) });

      const response = await post({ ...action, requestId, actorId: viewer.userId }, AbortSignal.timeout(16_000));
      if ([200, 403, 409, 422, 429].includes(response.status)) {
        return reply(response.status, { "Content-Type": "application/json", "Cache-Control": "no-store" },
          JSON.stringify(await response.json()));
      }
    } catch {
      return reply(503);
    }
    return reply(503);
  }

  return { submit, csrf: form.token };
}
