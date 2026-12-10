import type { Player } from "./state.ts";

const shopSlots = ["title", "nameColor", "frame"] as const;
export type ShopSlot = typeof shopSlots[number];
export type EquippedItems = Partial<Record<ShopSlot, string>>;
type NameColor = "red" | "green" | "blue" | "purple" | "gold";
export type ShopItem = { id: string; label: string; price: number } & (
  | { kind: "title" | "frame" }
  | { kind: "nameColor"; color: NameColor }
);
export type ShopBuy = { kind: "shopBuy"; itemId: string; expectedPrice: number };
export type ShopEquip = { kind: "equip"; slot: ShopSlot; itemId: string | null };
export type ShopAction = ShopBuy | ShopEquip;
export type ShopPurchase = { itemId: string; price: number; balance: number };

export const shopCatalog: readonly ShopItem[] = [];
export const ownedItemLimit = 500;
export const shopSpendWindowMs = 30 * 86_400_000;

export function isShopSlot(value: unknown): value is ShopSlot {
  return shopSlots.some(slot => slot === value);
}

export function isShopItemId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && value.trim() !== "" && value === value.trim();
}

export function isShopPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

export function resolveFlair(player: Pick<Player, "owned" | "equipped">, catalog = shopCatalog) {
  const flair: Partial<Record<ShopSlot, ShopItem>> = {};
  for (const item of catalog) {
    if (player.equipped?.[item.kind] === item.id && player.owned?.includes(item.id)) flair[item.kind] = item;
  }
  return flair;
}
