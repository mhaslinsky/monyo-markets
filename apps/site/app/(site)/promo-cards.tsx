import { DEFAULT_ALLOWANCE_AMOUNT, DEFAULT_ALLOWANCE_PERIOD } from "@monyo-markets/contract";
import type { PromoSlide } from "@monyo-markets/contract";
import { Coin } from "./lobby-cards.tsx";

const promo = "relative flex min-h-[114px] min-w-0 flex-col justify-center overflow-hidden rounded-[16px] px-4 py-3.5 text-white no-underline [box-shadow:0_10px_26px_rgba(70,20,160,.22)] max-[600px]:p-3";
const promoLink = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hype hover:[&_strong]:underline";
const promoBig = "relative z-1 mt-1.5 text-[23px] leading-none font-black tracking-[-.02em] uppercase italic wrap-anywhere [text-shadow:0_2px_14px_rgba(0,0,0,.25)] max-[600px]:text-[20px] wide:text-[25px]";
const promoText = "relative z-1 mt-1.5 text-[12.5px] opacity-92 wrap-anywhere max-[600px]:text-[11.5px]";
const promoKicker = "inline-flex items-center gap-1.5 text-[10.5px] font-black tracking-[.18em] uppercase opacity-95 wrap-anywhere max-[600px]:text-[9px] max-[600px]:tracking-[.12em] [&_.i]:size-[15px]";
const coin = "absolute size-11 rounded-[50%] bg-promo-coin [box-shadow:inset_0_0_0_2px_#e0a000,0_6px_14px_rgba(0,0,0,.3)]";

export function WeeklyDropCard() {
  return <PromoLink label="Weekly drop" headline={`+${DEFAULT_ALLOWANCE_AMOUNT} credits`}
    line={`Every ${DEFAULT_ALLOWANCE_PERIOD.replace(/ly$/, "")}. On the house.`}
    href="/faq#weekly-drop" background="bg-promo-drop" weekly />;
}

function PromoLink({ label, headline, line, href, background, weekly = false }: {
  label: string; headline: string; line: string; href: string; background: string; weekly?: boolean;
}) {
  return <a data-promo-card="" href={href} className={`${promo} ${promoLink} ${background}`}>
    <span className={promoKicker}>{weekly && <Coin />}{label}</span>
    <strong className={promoBig}>{headline}</strong>
    <span className={promoText}>{line}</span>
    {weekly && <span className={["absolute top-1/2 right-3 h-[84px] w-[92px] [transform:translateY(-50%)]",
      "max-[600px]:-top-1 max-[600px]:-right-1.5 max-[600px]:origin-top-right max-[600px]:[transform:scale(.5)]"].join(" ")} aria-hidden="true">
      <i className={`${coin} top-0 right-0`} /><i className={`${coin} top-5 right-[30px]`} /><i className={`${coin} top-[38px] right-1`} />
    </span>}
  </a>;
}

export function promoSlides(promos: PromoSlide[]) {
  const builtIn = [
    { label: "Bust protection", headline: "Broke? Reset to 500", line: "Under 50 credits, once a month",
      href: "/me#bankruptcy", background: "bg-promo-bust" },
    { label: "FAQ", headline: "New here? Start here", line: "Learn how markets work.",
      href: "/faq", background: "bg-[#263b87]" },
  ];
  return [
    { label: "Weekly drop", card: <WeeklyDropCard /> },
    ...builtIn.map(slide => ({ label: slide.label, card: <PromoLink {...slide} /> })),
    ...promos.map(({ kicker, headline, line }) => ({ label: kicker, card: <div data-promo-card="" className={`${promo} bg-[#263b87]`}>
      <span className={promoKicker}>{kicker}</span>
      <strong className={promoBig}>{headline}</strong>
      <span className={promoText}>{line}</span>
    </div> })),
  ];
}
