import type { Player } from "./state.ts";

const shopSlots = ["title", "nameColor", "frame"] as const;
export type ShopSlot = typeof shopSlots[number];
export type EquippedItems = Partial<Record<ShopSlot, string>>;
type NameColor = "red" | "green" | "blue" | "purple" | "gold";
type AvatarFrame = "bronze" | "silver" | "neon" | "gold";
export type ShopItem = { id: string; label: string; price: number } & (
  | { kind: "title" }
  | { kind: "nameColor"; color: NameColor }
  | { kind: "frame"; frame: AvatarFrame }
);
export type ShopBuy = { kind: "shopBuy"; itemId: string; expectedPrice: number };
export type ShopEquip = { kind: "equip"; slot: ShopSlot; itemId: string | null };
export type ShopAction = ShopBuy | ShopEquip;
export type ShopPurchase = { itemId: string; price: number; balance: number };

export const retiredTitles: readonly Extract<ShopItem, { kind: "title" }>[] = [
  { id: "title-coin-flipper", kind: "title", label: "Coin Flipper", price: 100 },
  { id: "title-sharp", kind: "title", label: "Sharp", price: 200 },
  { id: "title-house-money", kind: "title", label: "House Money", price: 250 },
  { id: "title-market-maker", kind: "title", label: "Market Maker", price: 300 },
  { id: "title-the-oracle", kind: "title", label: "The Oracle", price: 500 },
];

export const shopCatalog: readonly Exclude<ShopItem, { kind: "title" }>[] = [
  { id: "color-red", kind: "nameColor", color: "red", label: "Red name", price: 250 },
  { id: "color-green", kind: "nameColor", color: "green", label: "Green name", price: 250 },
  { id: "color-blue", kind: "nameColor", color: "blue", label: "Blue name", price: 250 },
  { id: "color-purple", kind: "nameColor", color: "purple", label: "Purple name", price: 400 },
  { id: "color-gold", kind: "nameColor", color: "gold", label: "Gold name", price: 750 },
  { id: "frame-bronze", kind: "frame", frame: "bronze", label: "Bronze frame", price: 200 },
  { id: "frame-silver", kind: "frame", frame: "silver", label: "Silver frame", price: 400 },
  { id: "frame-neon", kind: "frame", frame: "neon", label: "Neon frame", price: 500 },
  { id: "frame-gold", kind: "frame", frame: "gold", label: "Gold frame", price: 800 },
];
const equipmentCatalog = [...shopCatalog, ...retiredTitles];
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

export function resolveFlair(player: Pick<Player, "owned" | "equipped">, catalog: Iterable<ShopItem> = equipmentCatalog) {
  const flair: { [Slot in ShopSlot]?: Extract<ShopItem, { kind: Slot }> } = {};
  for (const item of catalog) {
    if (player.equipped?.[item.kind] !== item.id || !player.owned?.includes(item.id)) continue;
    switch (item.kind) {
      case "title": flair.title = item; break;
      case "nameColor": flair.nameColor = item; break;
      case "frame": flair.frame = item; break;
    }
  }
  return flair;
}
