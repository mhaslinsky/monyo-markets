"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ShopAction, ShopItem, ShopPurchase } from "@monyo-markets/contract";
import { playerFrameClass, playerNameClass } from "@monyo-markets/contract/player-display";
import type { PlayerDisplay } from "@monyo-markets/contract/player-display";
import { Coin, Icon } from "../../site-icons.tsx";
import { Player, PlayerTitle } from "../player.tsx";

type Slot = ShopItem["kind"];
type ShopProps = {
  catalog: readonly ShopItem[];
  player: PlayerDisplay;
  owned: readonly string[];
  balance: number;
  csrf?: string;
  action: string;
  initialView?: "profile" | "shop";
  children?: ReactNode;
};

const slots = ["title", "nameColor", "frame"] as const;
const groups = ["nameColor", "frame", "title"] as const;
const labels = {
  title: { slot: "Title", group: "Titles", icon: "tag" },
  nameColor: { slot: "Name color", group: "Name colors", icon: "palette" },
  frame: { slot: "Frame", group: "Avatar frames", icon: "frame" },
} as const;
const tickets: Record<string, { icon: "coinFlip" | "bolt" | "house" | "leaderboard" | "eye"; ink: string }> = {
  "title-coin-flipper": { icon: "coinFlip", ink: "ink-purple" },
  "title-sharp": { icon: "bolt", ink: "ink-red" },
  "title-house-money": { icon: "house", ink: "ink-green" },
  "title-market-maker": { icon: "leaderboard", ink: "ink-blue" },
  "title-the-oracle": { icon: "eye", ink: "ink-gold" },
};

const credits = new Intl.NumberFormat("en-US");
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hype";
const panel = "rounded-2xl border border-line bg-surface";
const caption = "text-[10px] font-black tracking-[.15em] text-text-2 uppercase";
const tabStyle = `min-h-10 cursor-pointer appearance-none rounded-lg border-0 bg-transparent px-3 text-[13px] font-extrabold text-text aria-pressed:bg-text aria-pressed:text-bg ${focus}`;
const primary = `flex min-h-11 cursor-pointer appearance-none items-center justify-center gap-2 rounded-xl border-0 bg-[#5c34bd] px-3 py-2 text-sm font-extrabold text-white hover:bg-[#4f2ca7] disabled:cursor-default disabled:opacity-65 min-[960px]:w-full ${focus}`;

function Price({ value }: { value: number }) {
  return <span className="inline-flex items-center gap-1 font-mono font-extrabold"><Coin />{credits.format(value)}</span>;
}

function Sample({ item, initials }: { item: ShopItem; initials: string }) {
  const sample = "grid h-11 place-items-center border-b border-line min-[960px]:h-[62px]";
  const stripes = "bg-[repeating-linear-gradient(135deg,transparent_0_9px,color-mix(in_srgb,currentColor_9%,transparent)_9px_10px)]";
  if (item.kind === "nameColor") {
    return <span aria-hidden="true" className={`${sample} ${stripes} relative player-name-color bg-[color-mix(in_srgb,currentColor_10%,var(--surface))] ink-${item.color}`}>
      <b className="text-3xl font-black tracking-tight italic min-[960px]:text-4xl">Aa</b>
      <span className="absolute inset-x-0 bottom-0 h-1 bg-[linear-gradient(to_right,currentColor_0_32%,color-mix(in_srgb,currentColor_65%,transparent)_32%_68%,color-mix(in_srgb,currentColor_35%,transparent)_68%)]" />
    </span>;
  }
  if (item.kind === "frame") {
    return <span aria-hidden="true" className={`${sample} ${stripes} bg-surface-2 text-text-3`}>
      <span className={`av bg-surface-3! text-text-2! [--av-size:35px]! min-[960px]:[--av-size:42px]! ${playerFrameClass({ frame: item })}`}>{initials}</span>
    </span>;
  }
  const ticket = tickets[item.id];
  return <span aria-hidden="true" className={`${sample} player-name-color bg-[color-mix(in_srgb,currentColor_8%,var(--surface))] ${ticket?.ink ?? "ink-purple"}`}>
    <span className="grid h-7 w-12 -rotate-8 place-items-center rounded-sm border border-current bg-surface shadow-[2px_2px_0_color-mix(in_srgb,currentColor_35%,transparent)] before:absolute before:inset-x-1 before:inset-y-0.5 before:border-0 before:border-x before:border-dashed before:border-current before:opacity-45">
      <Icon name={ticket?.icon ?? "tag"} />
    </span>
  </span>;
}

function withPreview(player: PlayerDisplay, item?: ShopItem): PlayerDisplay {
  if (!item) return player;
  const flair = { ...player.flair };
  switch (item.kind) {
    case "title": flair.title = item; break;
    case "nameColor": flair.nameColor = item; break;
    case "frame": flair.frame = item; break;
  }
  return { ...player, flair };
}

export function ShopTab({ catalog, player, owned, balance, csrf, action, initialView = "profile", children }: ShopProps) {
  const [shop, setShop] = useState(initialView === "shop");
  const [selectedId, setSelectedId] = useState<string | null>(catalog.find(item => item.id === "color-green")?.id ?? catalog[0]?.id ?? null);
  const [openSlot, setOpenSlot] = useState<Slot | null>(null);
  const [receipt, setReceipt] = useState<ShopPurchase>();
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const purchaseRequests = useRef(new Map<string, string>());
  const inFlight = useRef(false);
  const previewCard = useRef<HTMLElement>(null);
  const receiptBanner = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const selected = catalog.find(item => item.id === selectedId);
  const preview = withPreview(player, selected);
  const ownsSelected = selected && owned.includes(selected.id);
  const wearingSelected = selected && player.flair?.[selected.kind]?.id === selected.id;
  const short = selected ? Math.max(0, selected.price - balance) : 0;

  useEffect(() => {
    if (receipt && window.matchMedia("(width < 960px)").matches) {
      receiptBanner.current?.scrollIntoView({ block: "nearest" });
    }
  }, [receipt]);

  function select(item: ShopItem) {
    setSelectedId(item.id);
    setReceipt(undefined);
    setNotice("");
    if (window.matchMedia("(width < 960px)").matches) {
      previewCard.current?.focus({ preventScroll: true });
      previewCard.current?.scrollIntoView({ block: "start" });
    }
  }

  function submit(change: ShopAction) {
    if (!csrf || pending || inFlight.current) return;
    const purchaseKey = change.kind === "shopBuy" ? `${change.itemId}:${change.expectedPrice}` : undefined;
    const requestId = (purchaseKey && purchaseRequests.current.get(purchaseKey)) || crypto.randomUUID();
    if (purchaseKey) purchaseRequests.current.set(purchaseKey, requestId);
    const body = new URLSearchParams({ csrf, requestId, kind: change.kind, itemId: change.itemId ?? "" });
    if (change.kind === "shopBuy") body.set("expectedPrice", String(change.expectedPrice));
    else body.set("slot", change.slot);
    setNotice("");
    inFlight.current = true;
    startTransition(async () => {
      const unconfirmed = change.kind === "shopBuy" ? "Purchase unconfirmed. Try again." : "Equipment change unconfirmed.";
      try {
        const response = await fetch(action, { method: "POST", body });
        const result = response.headers.get("Content-Type")?.includes("application/json") ? await response.json() : null;
        if (purchaseKey && response.status < 500 && response.status !== 429 && response.status !== 409) {
          purchaseRequests.current.delete(purchaseKey);
        }
        if (response.ok && change.kind === "shopBuy" && result?.kind === "purchased") {
          setReceipt(result);
          setOpenSlot(catalog.find(item => item.id === change.itemId)?.kind ?? null);
        } else if (response.ok && change.kind === "equip" && result?.kind === "equipped") {
          setReceipt(undefined);
          setSelectedId(change.itemId);
          setNotice(change.itemId ? "Equipped." : "Unequipped.");
        } else {
          setNotice(response.status === 429 ? "Try again shortly." :
            response.status === 403 ? "Shop unavailable." : result?.text ?? unconfirmed);
        }
        if (response.ok || response.status === 422 || response.status === 403) startTransition(() => router.refresh());
      } catch {
        setNotice(unconfirmed);
      } finally {
        inFlight.current = false;
      }
    });
  }

  return <>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      {shop && <h1 className="text-[29px]/none font-black tracking-tight uppercase italic min-[960px]:text-[40px]">Profile shop</h1>}
      {children && <nav aria-label="Me" className={`${shop ? "ml-auto" : ""} inline-flex rounded-[13px] border border-line bg-surface-2 p-1`}>
        <button className={tabStyle} type="button" aria-pressed={!shop} onClick={() => setShop(false)}>Profile</button>
        <button className={tabStyle} type="button" aria-pressed={shop} onClick={() => setShop(true)}>Shop</button>
      </nav>}
    </div>
    {shop ? <>
      <div className={receipt || notice ? "mb-3.5 grid gap-2" : "sr-only"}>
        <div ref={receiptBanner} role="status" className={receipt ? "scroll-mt-28 flex items-center gap-3 rounded-xl border border-yes/40 bg-yes-tint p-3" : undefined}>
          {receipt && <>
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-yes-fill text-[#05261a]"><Icon name="check" /></span>
            <div><strong className="text-sm">{catalog.find(item => item.id === receipt.itemId)?.label} purchased</strong>
              <p className="text-xs text-text-2">{credits.format(receipt.price)} credits spent · {credits.format(receipt.balance)} remaining</p></div>
          </>}
        </div>
        <p role="status" className={notice ? "text-sm font-bold text-text-2" : "sr-only"}>{notice}</p>
      </div>
      <div className={`grid items-start gap-3.5 min-[960px]:grid-cols-[minmax(0,1fr)_354px] min-[960px]:gap-x-5 min-[960px]:[grid-template-areas:'catalog_preview'_'catalog_equipment'_'catalog_.'] min-[960px]:grid-rows-[auto_auto_1fr] ${receipt ? "[grid-template-areas:'preview'_'equipment'_'catalog']" : "[grid-template-areas:'preview'_'catalog'_'equipment']"}`}>
        <section ref={previewCard} tabIndex={-1} aria-labelledby="shop-preview" className="scroll-mt-28 overflow-hidden rounded-2xl border border-hype/60 bg-surface [grid-area:preview]">
          <div className="bg-[repeating-radial-gradient(circle_at_110%_-35%,transparent_0_11px,color-mix(in_srgb,var(--hype)_24%,transparent)_11px_12px),linear-gradient(110deg,var(--surface),color-mix(in_srgb,var(--hype)_16%,var(--surface)))] px-4 py-3.5 min-[960px]:p-[18px]">
            <div className="flex items-center justify-between gap-2">
              <h2 id="shop-preview" className={`${caption} flex items-center gap-1.5`}><Icon name="eye" />{selected ? "Player preview" : "Equipped look"}</h2>
              <a href="#shop-equipment" className={`inline-flex items-center gap-1 text-[11px] font-bold text-text-2 no-underline min-[960px]:hidden ${focus}`}>Equipment <Icon name="chevronDown" /></a>
            </div>
            <div className="mt-2 flex items-center gap-3 min-[960px]:mt-4">
              <span className="flex shrink-0 rounded-full ring-1 ring-hype/60 ring-offset-2 ring-offset-surface [&_.av]:[--av-size:48px]! min-[960px]:[&_.av]:[--av-size:64px]!">
                <Player player={preview} avatarOnly cosmetics />
              </span>
              <div className="min-w-0">
                <p className={`text-[23px]/[1.05] font-black tracking-tight italic wrap-anywhere min-[960px]:text-[26px] ${playerNameClass(preview.flair) ?? ""}`}>{preview.name}</p>
                <PlayerTitle player={preview} />
              </div>
            </div>
          </div>
          {selected && <div className="border-0 border-t border-dashed border-hype/60 px-4 py-3 min-[960px]:p-[18px]">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 min-[960px]:grid min-[960px]:justify-stretch">
              <div className="flex flex-1 flex-wrap items-end justify-between gap-x-3 gap-y-1">
                <div>
                  <p className={caption}>{labels[selected.kind].slot}</p>
                  <h3 className="text-lg leading-tight font-black tracking-tight">{selected.label}</h3>
                </div>
                {ownsSelected ? <span className="text-xs font-extrabold text-yes">{wearingSelected ? "Equipped" : "Owned"}</span>
                  : <Price value={selected.price} />}
              </div>
              {ownsSelected ? !wearingSelected && <button type="button" className={primary} disabled={!csrf || pending}
                onClick={() => submit({ kind: "equip", slot: selected.kind, itemId: selected.id })}>
                <Icon name="wear" />Equip {selected.label}
              </button> : <button type="button" className={primary} disabled={!csrf || pending || short > 0}
                onClick={() => submit({ kind: "shopBuy", itemId: selected.id, expectedPrice: selected.price })}>
                <Icon name={short > 0 ? "lock" : "shop"} />Buy for {credits.format(selected.price)} credits
              </button>}
            </div>
            {!ownsSelected && (short > 0
              ? <p className="mt-2 text-sm font-bold text-no">{credits.format(short)} credits short</p>
              : <p className="mt-2 flex justify-between gap-2 text-xs text-text-2">
                Balance after purchase <b className="font-mono">{credits.format(balance - selected.price)} credits</b>
              </p>)}
            {!csrf && <p className="mt-2 text-xs text-text-2">Shop actions unavailable.</p>}
          </div>}
        </section>
        <div aria-label="Shop catalog" className="grid gap-3.5 [grid-area:catalog]">
          {groups.map(kind => <section key={kind} id={`shop-catalog-${kind}`} className={`${panel} scroll-mt-28 p-3 min-[960px]:px-[18px] min-[960px]:py-4`}>
            <h2 className="mb-2 flex items-center gap-2 text-xl leading-tight font-black tracking-tight"><Icon name={labels[kind].icon} />{labels[kind].group}</h2>
            <div className={`grid gap-2 ${kind === "frame" ? "grid-cols-2 min-[960px]:grid-cols-4" : "grid-cols-3 min-[960px]:grid-cols-5"}`}>
              {catalog.filter(item => item.kind === kind).map(item => {
                const equipped = player.flair?.[kind]?.id === item.id;
                const ownedItem = owned.includes(item.id);
                const shortage = item.price - balance;
                return <button key={item.id} type="button" aria-pressed={selected?.id === item.id} disabled={pending}
                  onClick={() => select(item)}
                  className={`relative flex min-w-0 cursor-pointer appearance-none flex-col overflow-hidden rounded-[10px] border border-line-2 bg-surface p-0 text-left text-text hover:border-hype aria-pressed:border-hype aria-pressed:ring-1 aria-pressed:ring-hype ${focus}`}>
                  <span className="w-full"><Sample item={item} initials={player.avatar.initials} /></span>
                  <span className="grid w-full gap-1 px-2 py-1.5 min-[960px]:py-2">
                    <strong className="text-[13px] leading-tight font-extrabold">{item.label}</strong>
                    <span className="flex flex-wrap items-center justify-between gap-x-1 text-[11px] [&_.i-coin]:size-3">
                      <Price value={item.price} />
                      {equipped ? <span className="font-bold text-yes">Equipped</span> :
                        ownedItem ? <span className="font-bold text-text-2">Owned</span> :
                        shortage > 0 && <span className="font-bold text-no">{credits.format(shortage)} short</span>}
                    </span>
                  </span>
                  {selected?.id === item.id && <span aria-hidden="true" className="absolute top-1.5 right-1.5 grid size-4 place-items-center rounded-full bg-[#5c34bd] text-white [&_.i]:size-3"><Icon name="check" /></span>}
                </button>;
              })}
            </div>
          </section>)}
        </div>
        <section id="shop-equipment" className={`${panel} [grid-area:equipment] scroll-mt-28 px-[18px] py-3.5`}>
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-black tracking-tight">Your equipment</h2>
            <span className="font-mono text-[11px] font-bold text-text-2">{slots.filter(kind => player.flair?.[kind]).length} / 3 slots</span>
          </div>
          {slots.map(kind => {
            const equipped = player.flair?.[kind];
            const choices = catalog.filter(item => item.kind === kind && owned.includes(item.id));
            const expanded = openSlot === kind && choices.length > 0;
            return <div key={kind} className="border-t border-line py-2">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-text-2"><Icon name={labels[kind].icon} /></span>
                <div className="flex-1"><p className={caption}>{labels[kind].slot}</p>
                  <p className={`text-[13px] font-extrabold ${equipped ? "" : "text-text-2"}`}>{equipped?.label ?? "None equipped"}</p></div>
                {choices.length > 0 ? <button type="button" aria-expanded={expanded} aria-label={`Change ${labels[kind].slot.toLowerCase()}`}
                  className={`inline-flex min-h-9 cursor-pointer appearance-none items-center gap-1 border-0 bg-transparent p-0 text-xs font-bold text-text-2 ${focus}`}
                  onClick={() => setOpenSlot(expanded ? null : kind)}>Change <Icon name="chevronDown" /></button>
                  : <a href={`#shop-catalog-${kind}`} aria-label={`Browse ${labels[kind].group.toLowerCase()}`}
                    className={`py-2 text-xs font-bold text-text-2 no-underline ${focus}`}>Browse</a>}
              </div>
              {expanded && <div className="mt-2 flex flex-wrap gap-1.5">
                {choices.map(item => <button key={item.id} type="button" disabled={!csrf || pending || equipped?.id === item.id}
                  className={`min-h-10 cursor-pointer appearance-none rounded-lg border border-line-2 bg-surface-2 px-2.5 text-xs font-extrabold text-text disabled:cursor-default disabled:text-text-2 ${focus}`}
                  onClick={() => submit({ kind: "equip", slot: kind, itemId: item.id })}>
                  {equipped?.id === item.id ? `✓ ${item.label}` : item.label}
                </button>)}
                {equipped && <button type="button" disabled={!csrf || pending}
                  className={`min-h-10 cursor-pointer appearance-none rounded-lg border-0 bg-transparent px-2.5 text-xs font-bold text-text-2 disabled:cursor-default ${focus}`}
                  onClick={() => submit({ kind: "equip", slot: kind, itemId: null })}>Unequip</button>}
              </div>}
            </div>;
          })}
        </section>
      </div>
    </> : children}
  </>;
}
