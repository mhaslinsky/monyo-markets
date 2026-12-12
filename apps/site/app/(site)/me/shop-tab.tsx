"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ShopItem } from "@monyo-markets/contract";

type Offer = Pick<ShopItem, "id" | "label" | "price"> & { requestId: string };
const tabStyle = "px-3 py-2 font-bold aria-pressed:border-b-2";

export function ShopTab({ offers, action, csrf, children }: {
  offers: Offer[]; action: string; csrf: string; children: ReactNode;
}) {
  const [shop, setShop] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice("");
    const data = new FormData(event.currentTarget);
    const body = new URLSearchParams(Array.from(data, ([field, value]) => [field, String(value)]));
    try {
      const response = await fetch(action, { method: "POST", body });
      const result = response.headers.get("Content-Type")?.includes("application/json") ? await response.json() : null;
      if (response.ok && result?.kind === "purchased") {
        setNotice("Purchased.");
        router.refresh();
      } else if (result?.kind === "priceChanged") {
        setNotice(`Price changed to ${result.price} credits.`);
        router.refresh();
      } else {
        setNotice(result?.text ?? "Purchase unconfirmed. Try again.");
      }
    } catch {
      setNotice("Purchase unconfirmed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <nav aria-label="Me" className="mb-3 flex gap-2">
      <button className={tabStyle} aria-pressed={!shop} onClick={() => setShop(false)}>Profile</button>
      <button className={tabStyle} aria-pressed={shop} onClick={() => setShop(true)}>Shop</button>
    </nav>
    {shop ? <section aria-label="Shop" className="grid gap-3">
      <p role="status">{notice}</p>
      {offers.map(({ id, label, price, requestId }) => <form key={id} method="post" action={action} onSubmit={buy}
        className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3">
        <input type="hidden" name="csrf" value={csrf} />
        <input type="hidden" name="kind" value="shopBuy" />
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="itemId" value={id} />
        <input type="hidden" name="expectedPrice" value={price} />
        <span>{label}</span><button disabled={pending}>Buy for {price} credits</button>
      </form>)}
      {offers.length === 0 && <p>You own every item.</p>}
    </section> : children}
  </>;
}
