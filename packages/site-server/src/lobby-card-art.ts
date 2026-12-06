import { pickMarketArt } from "@monyo-markets/contract/card-art";
import { isMarketArt } from "@monyo-markets/contract";
import type { MarketArt } from "@monyo-markets/contract";
import { html, htmlString } from "./site-html.ts";
import type { Market } from "@monyo-markets/contract";

const drawings = {
  record: html`
    <circle class="art-vinyl" cx="50" cy="50" r="43"/>
    <path class="art-grooves" d="M50 13a37 37 0 1 0 37 37A37 37 0 0 0 50 13Zm0 5a32 32 0 1 0 32 32A32 32 0 0 0 50 18Zm0 5a27 27 0 1 0 27 27A27 27 0 0 0 50 23Z"/>
    <path class="art-shine" d="M19 35a35 35 0 0 1 15-16m32 62a35 35 0 0 0 15-16"/>
    <circle class="art-pink" cx="50" cy="50" r="17"/>
    <path class="art-grooves" d="M35 55h30m-26 5h22"/>
    <circle class="art-vinyl" cx="50" cy="50" r="3"/>
  `,
  coffee: html`
    <ellipse class="art-purple" cx="50" cy="78" rx="40" ry="10"/>
    <path class="art-gold" d="M68 41h10c20 0 15 24-8 25l-4-7c13 0 17-10 7-10h-6Z"/>
    <path class="art-cream" d="M18 42h55l-5 23c-2 18-40 19-44 1Z"/>
    <ellipse class="art-brown" cx="45.5" cy="42" rx="27.5" ry="9"/>
    <path class="art-detail" d="M30 42q16-7 30 0m-24-13c-10-7 10-10 3-18m13 16c-9-6 9-11 4-18"/>
  `,
  snowflake: html`
    <path class="art-ice" d="m50 8 35 20v44L50 92 15 72V28Z"/>
    <path class="art-line" d="M50 15v70M20 32l60 36M20 68l60-36M41 21l9 9 9-9M41 79l9-9 9 9M19 44l13-5-1-13m38 48-1-13 13-5m-62 0 13 5-1 13m38-48-1 13 13 5"/>
    <circle class="art-cream" cx="50" cy="50" r="6"/>
  `,
  trophy: html`
    <path class="art-gold" d="M30 25H12v11c0 15 11 21 25 21m33-32h18v11c0 15-11 21-25 21M45 58h10v18H45Zm-13 18h36l7 13H25Z"/>
    <path class="art-gold" d="M27 14h46v23a23 23 0 0 1-46 0Z"/>
    <path class="art-detail" d="M36 24v12q0 10 7 14"/>
    <path class="art-cream" d="m52 26 3 6 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z"/>
  `,
  pizza: html`
    <path class="art-gold" d="M14 24Q50 0 86 24L50 90Z"/>
    <path class="art-orange" d="M14 24Q50 0 86 24l-6 11Q50 16 20 35Z"/>
    <circle class="art-pink" cx="39" cy="40" r="7"/>
    <circle class="art-pink" cx="62" cy="45" r="7"/>
    <circle class="art-pink" cx="49" cy="63" r="6"/>
    <path class="art-detail" d="m53 33 3 1m-16 20 3 2m9 19 3-3"/>
  `,
  calendar: html`
    <rect class="art-cream" x="16" y="20" width="68" height="68" rx="8"/>
    <path class="art-pink" d="M24 20h52a8 8 0 0 1 8 8v14H16V28a8 8 0 0 1 8-8Z"/>
    <path class="art-line" d="M33 11v18m34-18v18"/>
    <path class="art-detail" d="M30 55h8m8 0h8m8 0h8m-40 9h8m8 0h8m8 0h8m-40 9h8m8 0h8"/>
    <rect class="art-purple" x="61" y="69" width="10" height="9" rx="2"/>
  `,
  train: html`
    <path class="art-line" d="m33 75-12 15m46-15 12 15M27 84h46"/>
    <rect class="art-orange" x="22" y="12" width="56" height="66" rx="16"/>
    <rect class="art-ice" x="30" y="24" width="40" height="26" rx="5"/>
    <path class="art-line" d="M50 25v24m-20 5h40"/>
    <circle class="art-cream" cx="36" cy="64" r="5"/>
    <circle class="art-cream" cx="64" cy="64" r="5"/>
  `,
  "party-popper": html`
    <path class="art-pink" d="m36 33 31 31-51 22Z"/>
    <path class="art-gold" d="m29 52 20 20-9 4-15-15Zm-7 18 9 9-15 7Z"/>
    <ellipse class="art-purple" cx="51.5" cy="48.5" rx="7" ry="22" transform="rotate(-45 51.5 48.5)"/>
    <path class="art-spark" d="M48 32q-10-12 2-20m10 25q4-18 19-21m-13 32q13-10 22-2M29 23l-4-7m54 49 8 3M67 13l2-5"/>
    <circle class="art-ice" cx="85" cy="31" r="3"/>
  `,
  microphone: html`
    <rect class="art-pink" x="34" y="10" width="32" height="54" rx="16"/>
    <path class="art-detail" d="M35 24h11m-12 8h12m-12 8h12m8-16h11m-11 8h12m-12 8h12"/>
    <path class="art-gold" d="M23 42h5v7a22 22 0 0 0 44 0v-7h5v7a27 27 0 0 1-24 27v10h13v5H34v-5h13V76a27 27 0 0 1-24-27Z"/>
  `,
  gift: html`
    <path class="art-gold" d="M50 33c-3-25-28-26-24-12 2 8 14 11 24 12Zm0 0c3-25 28-26 24-12-2 8-14 11-24 12Z"/>
    <rect class="art-pink" x="19" y="42" width="62" height="43" rx="5"/>
    <rect class="art-purple" x="13" y="31" width="74" height="16" rx="4"/>
    <path class="art-gold" d="M43 31h14v54H43Z"/>
  `,
  football: html`
    <path class="art-brown" d="M13 82Q4 9 86 13q12 76-73 69Z"/>
    <path class="art-cream" d="m19 45 35 35-10 2-28-28Zm26-27 37 37 3-10-29-30Z"/>
    <path class="art-spark" d="m36 64 28-28M36 52l12 12m-2-22 12 12m-2-22 12 12"/>
  `,
  basketball: html`
    <circle class="art-orange" cx="50" cy="50" r="38"/>
    <path class="art-line" d="M12 50h76M50 12v76M23 23c35 10 35 44 0 54m54-54c-35 10-35 44 0 54"/>
    <path class="art-detail" d="M27 43a24 24 0 0 1 13-15"/>
  `,
  laptop: html`
    <rect class="art-purple" x="17" y="16" width="66" height="54" rx="7"/>
    <rect class="art-ice" x="24" y="23" width="52" height="38" rx="3"/>
    <path class="art-detail" d="m31 50 20-20m-11 24 23-23"/>
    <path class="art-cream" d="M17 68h66l10 11-6 6H13l-6-6Z"/>
    <path class="art-line" d="M40 76h20"/>
  `,
  plane: html`
    <path class="art-spark" d="M11 84l22-22m-1 24 15-15m-35-7 11-11"/>
    <path class="art-ice" d="M74 15c6-6 17-5 15 3-1 4-3 8-6 11L67 46l8 32-7 7-14-26-13 12 2 12-5 5-9-17-17-9 5-5 13 2 11-13-26-14 7-7 33 8Z"/>
    <path class="art-detail" d="m64 32 11-11"/>
  `,
  cake: html`
    <ellipse class="art-purple" cx="50" cy="81" rx="39" ry="9"/>
    <path class="art-gold" d="M19 47h62v29q-31 15-62 0Z"/>
    <path class="art-pink" d="M19 48q31-15 62 0v12q-8 11-15 0-8 13-16 2-8 11-16-2-7 11-15 0Z"/>
    <path class="art-ice" d="M45 27h10v22H45Z"/>
    <path class="art-orange" d="M50 9c-17 20 17 20 0 0Z"/>
    <path class="art-detail" d="M28 72q22 7 44 0"/>
  `,
  dog: html`
    <path class="art-brown" d="M32 23C13 5 5 25 10 48c3 10 14 9 22 2Zm36 0c19-18 27 2 22 25-3 10-14 9-22 2Z"/>
    <path class="art-gold" d="M24 45a26 26 0 0 1 52 0v16c0 29-52 29-52 0Z"/>
    <ellipse class="art-cream" cx="50" cy="66" rx="17" ry="13"/>
    <path class="art-line" d="M37 48v2m26-2v2m-23 18q5 6 10 0 5 6 10 0m-10-5v5"/>
    <ellipse class="art-vinyl" cx="50" cy="60" rx="6" ry="4"/>
  `,
  rain: html`
    <path class="art-ice" d="M22 61a15 15 0 1 1 3-30 21 21 0 0 1 39 1 15 15 0 1 1 8 29Z"/>
    <path class="art-detail" d="M32 35a14 14 0 0 1 21-9"/>
    <path class="art-spark" d="m29 68-7 11m22-8-8 15m22-15-8 15m22-18-7 11"/>
  `,
  sun: html`
    <path class="art-spark" d="M50 6v12m0 64v12M6 50h12m64 0h12M19 19l9 9m44 44 9 9M19 81l9-9m44-44 9-9"/>
    <circle class="art-gold" cx="50" cy="50" r="26"/>
    <path class="art-detail" d="M34 47a17 17 0 0 1 13-13m18 22a17 17 0 0 1-8 9"/>
  `,
  clock: html`
    <circle class="art-purple" cx="50" cy="50" r="40"/>
    <circle class="art-cream" cx="50" cy="50" r="33"/>
    <path class="art-line" d="M50 23v4m0 46v4M23 50h4m46 0h4M50 32v18l14 10"/>
    <circle class="art-pink" cx="50" cy="50" r="4"/>
  `,
  dice: html`
    <rect class="art-purple" x="13" y="16" width="52" height="52" rx="9" transform="rotate(-15 39 42)"/>
    <path class="art-spark" d="M26 33h0m12 8h0m11 9h0"/>
    <rect class="art-cream" x="44" y="42" width="43" height="43" rx="8" transform="rotate(12 65 63)"/>
    <path class="art-line" d="M56 51h0m22 5h0M52 72h0m22 5h0"/>
  `,
  neutral: html`
    <circle class="art-purple" cx="50" cy="50" r="36"/>
    <path class="art-grooves" d="M14 50h72M50 14v72m-25-61 50 50m0-50L25 75"/>
    <path class="art-gold" d="M50 19q5 26 31 31-26 5-31 31-5-26-31-31 26-5 31-31Z"/>
    <circle class="art-pink" cx="50" cy="50" r="8"/>
  `,
} satisfies Record<MarketArt, ReturnType<typeof html>>;

function cardArt(market: Pick<Market, "art" | "question">) {
  return isMarketArt(market.art) ? market.art : pickMarketArt(market.question);
}

export function cardArtDrawing(market: Pick<Market, "art" | "question">) {
  const art = cardArt(market);
  return { art, drawing: htmlString(drawings[art]) };
}

export function renderCardArt(market: Pick<Market, "art" | "question">) {
  const art = cardArt(market);
  return html`<svg class="market-art" data-market-art="${art}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
    ${drawings[art]}
  </svg>`;
}
