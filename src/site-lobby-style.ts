import { CARD_ART_STYLES } from "./site-card-art-style.ts";
import { LEADERBOARD_MOTION_STYLES } from "./site-leaderboard-motion-style.ts";
import { MARKET_PAGE_STYLES } from "./site-market-page-style.ts";
import { RESULTS_MOTION_STYLES } from "./site-results-motion-style.ts";
import { LOBBY_TAG_STYLES } from "./site-lobby-tags-style.ts";
import { LOBBY_MOTION_STYLES } from "./site-lobby-motion-style.ts";
import { COUNTDOWN_STYLES } from "./site-countdown-style.ts";
import { pageBackground, THEME_STYLES } from "./site-theme-style.ts";

export const STYLESHEET = `
body:not(.p-markets,.p-profile){font:1rem/1.5 system-ui,sans-serif;margin:0}
body:not(.p-markets,.p-profile) > main{max-width:42rem;margin:3rem auto;padding:0 1rem}
button{font:inherit}
:is(.p-markets,.p-profile){
  color-scheme:light dark;
  --font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,monospace;
  --bg:#eef1f7;--base-glow-1:rgba(106,61,245,.12);--base-glow-2:rgba(0,158,85,.07);
  --glow-1:var(--base-glow-1);--glow-2:var(--base-glow-2);
  --surface:#ffffff;--surface-2:#f3f5f9;--surface-3:#e7ebf2;
  --line:#dbe1eb;--line-2:#c4cddb;
  --text:#0a0f1c;--text-2:#475266;--text-3:#717c91;
  --yes:#007f44;--yes-fill:#00c46a;--yes-tint:#e2f6eb;--yes-line:#9fdcbc;
  --no:#cc1239;--no-fill:#ff3d64;--no-tint:#fde8ed;--no-line:#f3b0c0;
  --gold:#8c5c00;--gold-fill:#ffc83d;--gold-tint:#fff4d6;--gold-line:#e8c468;
  --win:#8c5c00;--win-fill:#ffc83d;--win-line:#e8c468;
  --hype:#6a3df5;--hype-2:#e0218f;
  --live:#e5173a;
  --base-soon-fill:#ff9f1a;--base-soon-tint:#fff0dc;
  --soon:#a85400;--soon-fill:var(--base-soon-fill);--soon-tint:var(--base-soon-tint);--soon-line:#f2c286;
  --locked:#5c687d;--locked-tint:#e6eaf1;
  --c1:#2f6bff;--c2:#8b46ff;--c3:#0596a8;--c4:#d8318f;--c5:#d97706;--c6:#3f8f1f;--c7:#d9532f;--c8:#5560e0;--c9:#8f8f00;--c10:#0e8f80;
  --header-bg:rgba(255,255,255,.9);--tab-bg:rgba(255,255,255,.96);
  --shadow:0 1px 2px rgba(10,15,28,.05),0 6px 20px rgba(10,15,28,.06);
}
@media (prefers-color-scheme: dark){
  :is(.p-markets,.p-profile){
    --bg:#05070c;--base-glow-1:rgba(138,92,255,.24);--base-glow-2:rgba(30,242,143,.08);
    --surface:#0f141d;--surface-2:#151c28;--surface-3:#1d2635;
    --line:#212b3b;--line-2:#2f3b51;
    --text:#f3f6fb;--text-2:#a8b3c7;--text-3:#717f97;
    --yes:#1ef28f;--yes-fill:#1ef28f;--yes-tint:rgba(30,242,143,.09);--yes-line:rgba(30,242,143,.36);
    --no:#ff5a78;--no-fill:#ff4d6d;--no-tint:rgba(255,77,109,.10);--no-line:rgba(255,77,109,.38);
    --gold:#ffc83d;--gold-fill:#ffc83d;--gold-tint:rgba(255,200,61,.09);--gold-line:rgba(255,200,61,.42);
    --win:#ffc83d;--win-fill:#ffc83d;--win-line:rgba(255,200,61,.42);
    --hype:#8a5cff;--hype-2:#ff3dbb;
    --live:#ff2b4a;
    --base-soon-tint:rgba(255,159,26,.11);
    --soon:#ffab3d;--soon-line:rgba(255,159,26,.46);
    --locked:#8a97ae;--locked-tint:rgba(138,151,174,.13);
    --c1:#5b8cff;--c2:#b07cff;--c3:#2fd4e0;--c4:#ff6bd6;--c5:#ffb347;--c6:#9be35f;--c7:#ff8a65;--c8:#9aa5ff;--c9:#e6e65c;--c10:#5eead4;
    --header-bg:rgba(5,7,12,.84);--tab-bg:rgba(9,12,19,.95);
    --shadow:0 1px 0 rgba(255,255,255,.035) inset,0 10px 30px rgba(0,0,0,.32);
  }
}
:is(.p-markets,.p-profile) *, :is(.p-markets,.p-profile) *::before, :is(.p-markets,.p-profile) *::after{box-sizing:border-box}

:is(.p-markets,.p-profile){margin:0;min-height:100vh;font:15px/1.45 var(--font);color:var(--text);
  background:${pageBackground("--glow-1", "--glow-2")};background-attachment:fixed}
:is(.p-markets,.p-profile) :where(a){color:inherit}
:is(.p-markets,.p-profile) :where(h1,h2,h3,p){margin:0}
.i{width:16px;height:16px;flex:none}
.wrap{max-width:1240px;margin:0 auto;padding:0 16px}
.main{padding-top:16px;padding-bottom:104px}
:is(.p-markets,.p-profile) :is(a,button):focus-visible{outline:3px solid var(--hype);outline-offset:2px;border-radius:10px}
.is-live{--edge:var(--live)} .is-soon{--edge:var(--soon-fill)} .is-locked{--edge:var(--locked)}

.top{
  position:sticky; top:0; z-index:30; background:var(--header-bg); -webkit-backdrop-filter:saturate(1.4) blur(14px);
  backdrop-filter:saturate(1.4) blur(14px); border-bottom:1px solid var(--line)
}
.bar-top{display:flex;align-items:center;gap:12px;height:60px}
.brand{display:inline-flex;align-items:center;gap:10px;min-height:44px;text-decoration:none;color:var(--text);flex:none}
.brand-mark{
  width:36px; height:36px; border-radius:10px; display:grid; place-items:center;
  background:linear-gradient(135deg,var(--hype),var(--hype-2));
  box-shadow:0 0 0 1px rgba(255,255,255,.2) inset,0 6px 18px rgba(138,92,255,.45); transform:skewX(-9deg)
}
.brand-mark b{color:#fff;font-weight:900;font-style:italic;font-size:20px;transform:skewX(9deg)}
.brand-word{display:flex;flex-direction:column;line-height:.9}
.brand-word span{font-weight:900;font-style:italic;font-size:21px;letter-spacing:-.03em}
.brand-word em{
  font-style:normal; font-weight:900; font-size:9.5px; letter-spacing:.36em; margin-top:4px;
  background:linear-gradient(90deg,var(--hype),var(--hype-2)); -webkit-background-clip:text; background-clip:text; color:transparent
}
.mainnav{display:none}
.wallet{
  margin-left:auto; display:inline-flex; align-items:center; gap:7px; min-height:44px; padding:5px 5px 5px 10px; border-radius:999px;
  background:var(--surface); border:1px solid var(--gold-line); text-decoration:none;
  box-shadow:0 0 0 3px var(--gold-tint),0 0 22px color-mix(in srgb,var(--gold-fill) 16%,transparent)
}
.wallet .i-coin{width:21px;height:21px}
.wallet-n{font-family:var(--mono);font-weight:800;font-size:16.5px;letter-spacing:-.02em}
.wallet-u{font-size:10.5px;color:var(--text-2);font-weight:800;text-transform:uppercase;letter-spacing:.08em;margin-right:2px}
.av{
  --av-size:32px; width:var(--av-size); height:var(--av-size); flex:none; border-radius:50%; display:inline-grid; place-items:center;
  background:var(--c); color:#0a0f1c; object-fit:cover; font-weight:900; font-size:calc(var(--av-size) * .38); letter-spacing:-.02em;
  line-height:1
}
.av-ring{box-shadow:0 0 0 2px var(--surface),0 0 0 3.5px var(--gold-fill)}

.ticker{display:flex;align-items:center;height:34px;background:#090c14;color:#dde4f0;border-top:1px solid rgba(255,255,255,.06);font-size:12.5px;overflow:hidden}
.ticker-label{
  flex:none; display:inline-flex; align-items:center; gap:7px; height:100%; padding:0 22px 0 14px; background:var(--live); color:#fff;
  font-weight:900; font-size:11px; letter-spacing:.14em; text-transform:uppercase;
  clip-path:polygon(0 0,100% 0,calc(100% - 10px) 100%,0 100%)
}
.ticker-viewport{
  flex:1; min-width:0; overflow:hidden; scrollbar-width:none;
  -webkit-mask-image:linear-gradient(90deg,transparent,#000 18px,#000 calc(100% - 28px),transparent);
  mask-image:linear-gradient(90deg,transparent,#000 18px,#000 calc(100% - 28px),transparent)
}
.ticker-track{
  display:inline-flex;
  width:max-content;
  white-space:nowrap;
  animation:tick 60s linear infinite
}
.ticker-items,.ticker-repeat,.ticker-dup{
  display:inline-flex;
  flex:1 0 auto
}
.ticker-viewport:hover .ticker-track,
.ticker-viewport:focus .ticker-track{
  animation-play-state:paused
}
@keyframes tick{
  to{transform:translateX(-50%)}
}
.tk{display:inline-flex;align-items:center;gap:8px;padding:0 20px 0 14px;border-right:1px solid rgba(255,255,255,.1)}
.tk-q{color:#b9c4d6;font-weight:700}
.tk-price{font-family:var(--mono);font-weight:800}
.tk-price.yes{color:#1ef28f}
.tk-price.no{color:#ff5a78}
.tk-price[class*="choice-"]::before{content:"";display:inline-block;width:7px;height:7px;margin-right:5px;border-radius:50%;background:var(--c)}
.tk-dot{width:7px;height:7px;border-radius:50%;background:#ff2b4a;box-shadow:0 0 8px #ff2b4a}
.tk-lock,.tk-soon{display:inline-flex}
.tk-lock .i,.tk-soon .i{width:13px;height:13px}
.tk-soon{color:#ffab3d} .tk-lock{color:#8a97ae}


.tabbar{
  position:fixed; left:0; right:0; bottom:0; z-index:30; display:grid; grid-template-columns:repeat(4,1fr); background:var(--tab-bg);
  -webkit-backdrop-filter:blur(14px); backdrop-filter:blur(14px); border-top:1px solid var(--line);
  padding-bottom:env(safe-area-inset-bottom)
}
.tab{
  position:relative; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px; min-height:62px;
  text-decoration:none; color:var(--text-3); font-size:12px; font-weight:800; letter-spacing:.02em
}
.tab .i{width:23px;height:23px}
.tab[aria-disabled="true"],.nav-a[aria-disabled="true"]{opacity:.55;cursor:default}
.tab.is-on{color:var(--text)}
.tab.is-on .i{color:var(--hype)}
.tab.is-on::before{
  content:""; position:absolute; top:-1px; left:30%; right:30%; height:3px; border-radius:0 0 3px 3px;
  background:linear-gradient(90deg,var(--hype),var(--hype-2)); box-shadow:0 0 14px var(--hype)
}
.tab-badge{
  position:absolute; top:7px; left:calc(50% + 7px); min-width:18px; height:18px; padding:0 5px; border-radius:99px;
  background:var(--live); color:#fff; font-size:10.5px; font-weight:900; display:grid; place-items:center;
  box-shadow:0 0 0 2px var(--surface)
}
.h1{font-size:30px;line-height:1;font-weight:900;font-style:italic;letter-spacing:-.03em;text-transform:uppercase}
.sec-head{display:flex;flex-direction:column;gap:12px;margin:20px 0 12px}
.sub{display:flex;align-items:center;gap:7px;margin-top:7px;color:var(--text-2);font-size:15px}
.live-dot{width:8px;height:8px;border-radius:50%;background:var(--live);box-shadow:0 0 10px var(--live)}
.pill{
  display:inline-flex; align-items:center; gap:5px; height:24px; padding:0 9px; border-radius:999px; font-size:11px; font-weight:900;
  letter-spacing:.07em; text-transform:uppercase; white-space:nowrap; line-height:1; flex:none
}
.pill .i{width:12px;height:12px}
.dot{position:relative;width:7px;height:7px;border-radius:50%;background:#fff;flex:none}
.dot::after{content:"";position:absolute;inset:0;border-radius:50%;background:#fff;animation:ping 1.6s cubic-bezier(0,0,.2,1) infinite}
@keyframes ping{75%,100%{transform:scale(2.6);opacity:0}}
.pill-live{background:var(--live);color:#fff;box-shadow:0 0 18px color-mix(in srgb,var(--live) 45%,transparent)}
.pill-soon{background:var(--soon-fill);color:#2a1300;box-shadow:0 0 18px color-mix(in srgb,var(--soon-fill) 45%,transparent)}
.pill-locked{background:var(--locked-tint);color:var(--locked);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--locked) 40%,transparent)}
.pill-new{color:var(--hype);box-shadow:inset 0 0 0 1.5px var(--hype)}
.chip-you,.chip-mine,.chip-kind{
  display:inline-flex; align-items:center; gap:5px; min-height:24px; padding:0 9px; border-radius:99px; font-size:12px;
  font-weight:800; max-width:100%; overflow-wrap:anywhere
}
.chip-you{padding-left:4px;background:var(--gold-tint);color:var(--gold);box-shadow:inset 0 0 0 1px var(--gold-line)}
.chip-you .i-coin{width:16px;height:16px}
.chip-mine{color:var(--hype);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--hype) 55%,transparent)}
.chip-kind{background:var(--surface-3);color:var(--text-2)}
.chips{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;margin:0 -16px;padding:2px 16px}
.chips::-webkit-scrollbar{display:none}
.chip{
  position:relative; flex:none; display:inline-flex; align-items:center; gap:7px; min-height:44px; padding:0 15px; border-radius:999px;
  background:var(--surface); border:1px solid var(--line); font-weight:800; font-size:15px; color:var(--text-2); cursor:pointer;
  white-space:nowrap
}
.chip b{font-family:var(--mono);font-size:12px;color:var(--text-3)}
.chip input{-webkit-appearance:none;appearance:none;position:absolute;inset:-1px;margin:0;border-radius:inherit;cursor:pointer}
.chip:has(input:checked){background:var(--text);color:var(--bg);border-color:var(--text)}
.chip:has(input:checked) b{color:inherit;opacity:.65}
.chip:has(input:focus-visible){outline:3px solid var(--hype);outline-offset:2px}
.chip-soon b{color:var(--soon)}

.btn{
  position:relative; z-index:2; display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px;
  padding:0 16px; border-radius:12px; font-weight:900; font-size:14px; letter-spacing:.01em; text-decoration:none; white-space:nowrap
}
.btn .i{width:17px;height:17px}
.btn-slack{
  color:#fff; background:linear-gradient(135deg,var(--hype),var(--hype-2));
  box-shadow:0 0 0 1px rgba(255,255,255,.16) inset,0 8px 22px color-mix(in srgb,var(--hype) 42%,transparent)
}
.btn-slack:hover{filter:brightness(1.1)}
.btn-ghost{color:var(--text);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line-2)}
.btn-xl{min-height:54px;padding:0 22px;font-size:16px;border-radius:14px;text-transform:uppercase;letter-spacing:.04em}
.tile{
  position:relative; display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:58px; padding:9px 12px;
  border-radius:12px; background:var(--t-tint); box-shadow:inset 0 0 0 1px var(--t-line)
}
.tile{flex-wrap:wrap}
.tile-yes{--t:var(--yes);--t-tint:var(--yes-tint);--t-line:var(--yes-line)}
.tile-no{--t:var(--no);--t-tint:var(--no-tint);--t-line:var(--no-line)}
.tile-l{display:flex;flex-direction:column;gap:2px}
.tile-side{font-size:12px;font-weight:900;letter-spacing:.12em;color:var(--t)}
.tile-mult{font-family:var(--mono);font-size:11.5px;color:var(--text-2);font-weight:600;white-space:nowrap}
.tile-px{margin-left:auto;font-family:var(--mono);font-size:clamp(17px, 5.2vw, 21px);font-weight:800;letter-spacing:-.04em;color:var(--t);line-height:1}
.tile-px small{font-size:.55em;margin-left:1px;opacity:.8}
.tile-lg .tile-px{font-size:34px}
.tile-lg{min-height:86px;padding:14px 16px}
.is-final .tile{--t:var(--locked);--t-tint:var(--locked-tint);--t-line:transparent}
.bar{grid-column:1/-1;display:block;width:100%;height:7px;border-radius:99px;overflow:hidden}
.odds-fill{fill:var(--c);stroke:var(--surface);stroke-width:1.5px;vector-effect:non-scaling-stroke}
.odds-fill.yes{fill:var(--yes-fill)}
.odds-fill.no{fill:var(--no-fill)}
.is-final .bar{opacity:.45}
.ch-more{font-size:12px;font-weight:700;color:var(--text-3);padding-left:4px}
.ch-list{grid-column:1/-1;display:flex;flex-direction:column;gap:5px}
.ch-fill{position:absolute;inset:0;width:100%;height:100%;fill:var(--c);opacity:.22}
.ch-row > :not(svg){position:relative}
.ch-row{
  position:relative; overflow:hidden; display:flex; align-items:center; gap:8px; min-height:36px; padding:3px 10px; border-radius:9px;
  background:var(--surface-2); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 30%,transparent)
}
.ch-dot{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c);flex:none}
.ch-label{font-weight:800;font-size:14px;overflow-wrap:anywhere}
.ch-fav{font-size:9.5px;font-weight:900;letter-spacing:.1em;text-transform:uppercase;padding:2px 5px;border-radius:5px;background:var(--gold-fill);color:#2a1d00}
.ch-px{margin-left:auto;font-family:var(--mono);font-weight:800;font-size:17px;letter-spacing:-.03em}
.ch-px small{font-size:.65em;opacity:.75}
.ch-mult{min-width:50px;text-align:right;font-family:var(--mono);font-size:11.5px;color:var(--text-2)}
.lobby-hero{display:block;margin-bottom:4px}
.feature{display:block;position:relative;overflow:hidden;padding:12px;margin-bottom:12px;border-radius:20px;border:1px solid var(--soon-line);
  background:radial-gradient(520px 260px at 100% 0%,color-mix(in srgb,var(--base-soon-fill) 20%,transparent),transparent 65%),linear-gradient(135deg,color-mix(in srgb,var(--hype) 14%,var(--surface)),var(--surface) 70%);
  box-shadow:var(--shadow),0 0 44px color-mix(in srgb,var(--soon-fill) 12%,transparent)}
.feature-head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center}
.feature-head>.market-sleeve{grid-column:1/-1}
.feature-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.feature-kicker{font-size:11.5px;font-weight:900;letter-spacing:.2em;text-transform:uppercase;color:var(--soon)}
.feature-q{margin:12px 0 10px;font-size:24px;line-height:1.08;font-weight:900;font-style:italic;letter-spacing:-.02em}
.feature-q a{text-decoration:none}
.feature-q a::after{content:"";position:absolute;inset:0;z-index:1}
.feature-by{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:15px;color:var(--text-2)}
.feature .clock{justify-content:flex-end;max-width:220px}
.feature .clock-cell{min-width:39px;padding-inline:4px}
.feature .clock-cell b{font-size:21px}
.feature .clock-when{text-align:right}
.feature-grid{display:grid;gap:10px;margin-top:12px}
.feature-odds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.feature-grid .btn{min-height:44px}
.promos{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding-inline:16px;scrollbar-width:none;margin:0 -16px;padding:0 16px}
.promos::-webkit-scrollbar{display:none}
.promo{
  position:relative; flex:0 0 86%; scroll-snap-align:start; display:flex; flex-direction:column; justify-content:center;
  min-height:114px; padding:14px 16px; border-radius:16px; text-decoration:none; color:#fff; overflow:hidden;
  box-shadow:0 10px 26px rgba(70,20,160,.22)
}
.promo-drop{background:radial-gradient(170px 120px at 92% 40%,rgba(255,200,61,.55),transparent 70%),linear-gradient(120deg,#4f22ff,#b21cff 55%,#ff3d9a)}
.promo-bust{background:repeating-linear-gradient(135deg,rgba(255,255,255,.05) 0 10px,transparent 10px 20px),linear-gradient(120deg,#26060e,#7a0b25 60%,#ff2b4a)}
.promo-kicker{display:inline-flex;align-items:center;gap:6px;font-size:10.5px;font-weight:900;letter-spacing:.18em;text-transform:uppercase;opacity:.95}
.promo-kicker .i{width:15px;height:15px}
.promo-big{
  position:relative; z-index:1; margin-top:6px; font-size:clamp(17px, 5.2vw, 21px); line-height:1; font-weight:900; font-style:italic;
  text-transform:uppercase; letter-spacing:-.02em; text-shadow:0 2px 14px rgba(0,0,0,.25)
}
.promo-bust .promo-big{font-size:23px}
.promo-sub{position:relative;z-index:1;margin-top:6px;font-size:12.5px;opacity:.92;max-width:78%}
.promo-art{position:absolute;right:12px;top:50%;width:92px;height:84px;transform:translateY(-50%)}
.promo-art i{
  position:absolute; width:44px; height:44px; border-radius:50%;
  background:radial-gradient(circle at 35% 30%,#fff6cf,#ffc83d 45%,#c98a00);
  box-shadow:inset 0 0 0 2px #e0a000,0 6px 14px rgba(0,0,0,.3)
}
.promo-art i:nth-child(1){right:0;top:0} .promo-art i:nth-child(2){right:30px;top:20px} .promo-art i:nth-child(3){right:4px;top:38px}

.board{display:flex;flex-direction:column;gap:12px}
.board-head{display:none}
.mkt{
  position:relative; display:grid; grid-template-columns:minmax(0,1fr); grid-template-areas:"status" "q" "by" "x" "odds" "foot";
  padding:14px 14px 12px 18px; background:var(--surface); border:1px solid var(--line); border-radius:16px; box-shadow:var(--shadow);
  overflow:hidden
}
.mkt::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--edge)}
.mkt-q,.mkt-by,.mkt-x,.feature-q,.feature-by{overflow-wrap:anywhere}
.mkt-tags:empty{display:none}
.mkt-by .av{--av-size:20px}
.feature-by .av{--av-size:22px}
.mkt:hover{border-color:var(--line-2)}
.mkt.is-soon{
  border-color:var(--soon-line); box-shadow:var(--shadow),0 0 30px color-mix(in srgb,var(--soon-fill) 16%,transparent);
  background:linear-gradient(160deg,var(--base-soon-tint),transparent 45%),var(--surface)
}
.mkt.is-locked{background:repeating-linear-gradient(135deg,transparent 0 14px,color-mix(in srgb,var(--locked) 6%,transparent) 14px 28px),var(--surface)}
.mkt-status{grid-area:status;display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.mkt-tags{display:flex;gap:6px;order:1}
.mkt-when{
  order:2; margin-left:auto; display:inline-flex; align-items:center; gap:5px; font-family:var(--mono); font-size:12.5px;
  font-weight:700; color:var(--text-2); white-space:nowrap
}
.mkt-when .i{width:14px;height:14px}
.mkt-when.is-hot{color:var(--soon)}
.mkt-q{grid-area:q;margin:8px 0 4px;font-size:18.5px;line-height:1.22;font-weight:800;letter-spacing:-.01em}
.mkt-q a{display:flex;align-items:center;min-height:44px;text-decoration:none;color:var(--text)}
.mkt-q a:focus-visible::after,.feature-q a:focus-visible::after{outline:3px solid var(--hype);outline-offset:-4px;border-radius:inherit}
.mkt-q a::after{content:"";position:absolute;inset:0;z-index:1}
.mkt-by{grid-area:by;display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;font-size:15px;color:var(--text-2)}
.mkt-x{grid-area:x;display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12.5px;color:var(--text-2)}
.mkt-x .i{width:14px;height:14px;color:var(--no)}
.mkt-odds{grid-area:odds;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px}
.mkt-foot{grid-area:foot;display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;margin-top:12px}
.mkt-vol{font-size:12.5px;color:var(--text-3)}
.mkt-split i{font-style:normal}
.mkt-vol b{font-family:var(--mono);color:var(--text);font-weight:800}
.mkt-foot .btn{margin-left:auto}
.clock{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.clock-cell{
  display:flex; flex-direction:column; align-items:center; min-width:52px; padding:7px 6px 5px; border-radius:10px; background:#0a0d15;
  box-shadow:inset 0 0 0 1px rgba(255,159,26,.45),0 0 18px rgba(255,159,26,.16)
}
.clock-cell b{font-family:var(--mono);font-size:25px;font-weight:800;line-height:1;color:#ffb340;text-shadow:0 0 12px rgba(255,159,26,.6)}
.clock-cell small{margin-top:3px;font-size:9px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#a99172}
.clock>i{font-style:normal;font-family:var(--mono);font-weight:800;font-size:20px;color:var(--soon)}
.clock-when{width:100%;font-size:12.5px;color:var(--text-2)}
.choice-1{--c:var(--c1)}
.choice-2{--c:var(--c2)}
.choice-3{--c:var(--c3)}
.choice-4{--c:var(--c4)}
.choice-5{--c:var(--c5)}
.choice-6{--c:var(--c6)}
.choice-7{--c:var(--c7)}
.choice-8{--c:var(--c8)}
.choice-9{--c:var(--c9)}
.choice-10{--c:var(--c10)}
.board-empty{padding:16px}
.board:not(:has(.mkt)){min-height:54px}
.lobby:has(#filter-all:checked) .board:has(.mkt) .board-empty,
.lobby:has(#filter-live:checked) .board:has(.mkt:not(.is-locked)) .board-empty,
.lobby:has(#filter-soon:checked) .board:has(.mkt.is-soon) .board-empty,
.lobby:has(#filter-locked:checked) .board:has(.mkt.is-locked) .board-empty,
.lobby:has(#filter-live:checked) .mkt.is-locked,
.lobby:has(#filter-soon:checked) .mkt:not(.is-soon),
.lobby:has(#filter-locked:checked) .mkt:not(.is-locked){display:none}
.sign-out{margin-top:20px}
.sign-out button{min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--text);cursor:pointer}
.announcement{
  display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;
  padding:5px 12px;margin-bottom:12px;border:1px solid var(--line);border-radius:10px;
  background:var(--surface-2);color:var(--text);overflow-wrap:anywhere
}
.announcement button{
  min-height:44px;padding:0 10px;border:1px solid var(--line);border-radius:8px;
  background:var(--surface);color:var(--text);font-size:14px;cursor:pointer
}
@media (min-width:960px){
  .announcement button{min-height:26px}
  .wrap{padding:0 24px}
  .main{padding-top:24px;padding-bottom:56px}
  .tabbar{display:none}
  .bar-top{height:64px}
  .mainnav{display:flex;align-self:stretch;gap:2px;margin-left:30px}
  .nav-a{position:relative;display:inline-flex;align-items:center;gap:8px;padding:0 14px;text-decoration:none;font-weight:800;font-size:14.5px;color:var(--text-2)}
  a.nav-a:hover,.nav-a.is-on{color:var(--text)}
  .nav-a.is-on::after{
    content:""; position:absolute; left:10px; right:10px; bottom:-1px; height:3px; border-radius:3px 3px 0 0;
    background:linear-gradient(90deg,var(--hype),var(--hype-2)); box-shadow:0 0 12px var(--hype)
  }
  .nav-badge{
    display:inline-grid; place-items:center; min-width:20px; height:20px; padding:0 6px; border-radius:99px; background:var(--live);
    color:#fff; font-size:11px; font-weight:900
  }
  .h1{font-size:40px}
  .sec-head{flex-direction:row;align-items:flex-end;justify-content:space-between;margin:28px 0 14px}
  .chips{margin:0;padding:0;overflow:visible}

  .lobby-hero:not(.has-feature) .promos{flex-direction:row}
  .lobby-hero:not(.has-feature) .promo{min-height:104px}
  .lobby-hero.has-feature{display:grid;grid-template-columns:minmax(0,1fr) 372px;gap:20px}
  .feature{padding:14px 16px 18px;margin-bottom:0}
  .feature-q{font-size:30px}
  .feature-grid{grid-template-columns:minmax(0,1fr) auto;gap:16px}
  .feature-grid .btn{align-self:start;min-height:86px;padding:0 26px}
  .promos{flex-direction:column;gap:14px;margin:0;padding:0;overflow:visible}
  .promo{flex:1 1 0;min-height:0}
  .promo-big{font-size:30px}
  .promo-bust .promo-big{font-size:25px}

  .board{
    --board-cols:172px minmax(0,1fr) 320px 164px; gap:0; background:var(--surface); border:1px solid var(--line); border-radius:18px;
    overflow:hidden; box-shadow:var(--shadow)
  }
  .board-head{
    display:grid; grid-template-columns:var(--board-cols); column-gap:18px; padding:11px 20px 11px 24px;
    border-bottom:1px solid var(--line); background:var(--surface-2); font-size:11px; font-weight:900; letter-spacing:.12em;
    text-transform:uppercase; color:var(--text-3)
  }
  .board-head span:last-child{text-align:center}
  .mkt{
    grid-template-columns:var(--board-cols); grid-template-rows:auto auto auto 1fr;
    grid-template-areas:"status q odds foot" "status by odds foot" "status x odds foot" "status . odds foot"; column-gap:18px;
    padding:16px 20px 16px 24px; border:0; border-bottom:1px solid var(--line); border-radius:0; box-shadow:none
  }
  .mkt:last-child{border-bottom:0}
  .mkt.is-soon{box-shadow:inset 0 0 0 1px var(--soon-line);border-color:var(--line)}
  .mkt-status{flex-direction:column;align-items:flex-start;gap:8px}
  .mkt-tags{flex-wrap:wrap;order:2}
  .mkt-when{order:1;margin-left:0}
  .mkt-q{margin:0 0 6px;font-size:18px}
  .mkt-q a{min-height:22px}
  .mkt-odds{margin-top:0;align-self:center}
  .mkt-odds .ch-row{min-height:31px}
  .mkt-foot{flex-direction:column;align-items:stretch;justify-content:center;gap:8px;margin-top:0;align-self:center;text-align:center}
  .mkt-foot .btn{margin-left:0;order:1}
  .mkt-vol{order:2}
  .mkt-split{display:block}
  .mkt-split i{display:none}
}

@media (960px <= width < 1100px){
  .board{--board-cols:136px minmax(0,1fr) 260px 136px}
  .lobby-hero.has-feature{grid-template-columns:minmax(0,1fr) 290px}
  .feature-head{gap:10px}
  .feature .clock{max-width:175px}
  .feature-grid .btn{padding:0 14px}
  .tile-lg .tile-px{font-size:25px}
  .tile-px{font-size:20px}
}

@media (prefers-reduced-motion:reduce){
  .dot::after{animation:none}
  .ticker-viewport{overflow-x:auto}
  .ticker-track{animation:none}
  .ticker-repeat,.ticker-dup{display:none}
}

.pf-layout{display:grid;gap:18px}
.pf-main>section+section{margin-top:22px}
.pcard{position:relative;overflow:hidden;padding:18px;border-radius:20px;background:linear-gradient(160deg,color-mix(in srgb,var(--hype) 18%,var(--surface)),var(--surface) 55%);border:1px solid var(--line);box-shadow:var(--shadow)}
.pcard::before{content:"";pointer-events:none;position:absolute;top:-80px;right:-60px;width:240px;height:240px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--hype) 45%,transparent),transparent 70%)}
.pcard-id{position:relative;display:flex;align-items:center;gap:16px}
.pcard-av{position:relative;flex:none}
.pcard-av .av{--av-size:76px}
.pcard-av .av-ring{box-shadow:0 0 0 3px var(--surface),0 0 0 5.5px var(--gold-fill),0 0 30px color-mix(in srgb,var(--gold-fill) 35%,transparent)}
.rank-badge{position:absolute;right:-8px;bottom:-6px;min-width:32px;height:24px;padding:0 6px;border-radius:8px;display:grid;place-items:center;background:linear-gradient(135deg,var(--hype),var(--hype-2));color:#fff;font-family:var(--mono);font-weight:800;font-size:13px;box-shadow:0 0 0 2px var(--surface)}
.pcard-name{margin-top:6px;font-size:24px;line-height:1.05;font-weight:900;font-style:italic;letter-spacing:-.02em}
.pcard-rank{margin-top:4px;font-size:13px;color:var(--text-2)}
.pf-stats{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:16px 0 6px}
.pf-stats-public>.pf-stat:first-child{grid-column:1/-1}
.pf-stat{padding:11px 12px;border-radius:12px;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.pf-stat dt,.form-l{font-size:10.5px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:var(--text-3)}
.pf-stat dd{margin:4px 0 0;display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-family:var(--mono);font-size:24px;font-weight:800;letter-spacing:-.03em}
.pf-stat dd .i-coin{width:20px;height:20px}
.pf-stat-gold{background:var(--gold-tint);box-shadow:inset 0 0 0 1px var(--gold-line)}
.pf-clean{font-family:var(--font);font-size:10px;font-weight:900;letter-spacing:.06em;text-transform:uppercase;color:var(--yes);background:var(--yes-tint);padding:3px 6px;border-radius:6px}
.form{position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-top:14px}
.form-dots{display:flex;gap:5px}
.form-dots span{font-style:normal;width:28px;height:28px;border-radius:8px;display:grid;place-items:center;font-weight:900;font-size:13px}
.form-rec{margin-left:auto;font-family:var(--mono);font-size:13px;font-weight:700;color:var(--text-2)}
.bust{position:relative;margin-top:14px;padding:12px;border-radius:12px;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.bust-top{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:800;color:var(--text-2)}
.bust-top span{display:flex;align-items:center;gap:6px}
.bust-top .i{color:var(--no)}
.bust-top b{font-family:var(--mono);font-size:13px}
.bust-bar{display:block;width:100%;height:18px;margin-top:6px}
.bust-track{fill:var(--surface-3)}
.bust-fill{fill:url(#bust-fill)}
.bust-low{stop-color:var(--no-fill)}
.bust-mid{stop-color:var(--soon-fill)}
.bust-high{stop-color:var(--yes-fill)}
.bust-mark{stroke:var(--text);stroke-width:2;stroke-linecap:round}
.bust-scale{display:flex;justify-content:space-between;margin-top:5px;font-family:var(--mono);font-size:10.5px;color:var(--text-3)}
.plist,.hlist{display:flex;flex-direction:column;gap:10px}
.prow{position:relative;display:flex;flex-direction:column;gap:8px;padding:14px 14px 12px 18px;border-radius:16px;background:var(--surface);border:1px solid var(--line);text-decoration:none;box-shadow:var(--shadow);overflow:hidden}
.prow.is-soon{border-color:var(--soon-line)}
.prow-top{display:flex;align-items:center;gap:8px}
.prow-when{margin-left:auto;font-family:var(--mono);font-size:12px;font-weight:700;color:var(--text-2)}
.prow.is-soon .prow-when{color:var(--soon)}
.prow-q{font-size:16px;font-weight:800;line-height:1.25}
.prow-stats{display:grid;grid-template-columns:repeat(4,minmax(0,auto));justify-content:space-between;gap:8px;margin:0;padding-top:10px;border-top:1px dashed var(--line-2)}
.prow-cell{display:flex;flex-direction:column;gap:2px;font-family:var(--mono);font-weight:800;font-size:15px;overflow-wrap:anywhere}
.prow-cell dt{font-family:var(--font);font-size:9.5px;font-weight:900;letter-spacing:.09em;text-transform:uppercase;color:var(--text-3)}
.s-yes{color:var(--yes)} .s-no{color:var(--no)}
.s-choice::before{content:"";display:inline-block;width:8px;height:8px;margin-right:5px;border-radius:50%;background:var(--c);vertical-align:1px}
.hrow{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;min-height:66px;padding:10px 14px;border-radius:14px;background:var(--surface);border:1px solid var(--line);text-decoration:none}
.hrow-badge{width:52px;padding:5px 0;border-radius:8px;text-align:center;font-size:11px;font-weight:900;letter-spacing:.08em;text-transform:uppercase}
.prow-q a,.hrow-q a{text-decoration:none}
.prow-q a:hover,.hrow-q a:hover{text-decoration:underline}
.hrow-q{display:block;font-weight:800;font-size:14.5px;line-height:1.25;overflow-wrap:anywhere}
.hrow-meta{display:block;margin-top:3px;font-size:12.5px;color:var(--text-3);overflow-wrap:anywhere}
.hrow-net{font-family:var(--mono);font-size:19px;font-weight:800}
.hrow.is-won{border-color:var(--yes-line);background:linear-gradient(90deg,var(--yes-tint),transparent 55%),var(--surface)}
.hrow.is-won .hrow-badge{background:var(--yes-fill);color:#03130b;box-shadow:0 0 16px color-mix(in srgb,var(--yes-fill) 40%,transparent)}
.hrow.is-lost .hrow-badge{background:var(--no-tint);color:var(--no)}
.hrow.is-void .hrow-badge{background:var(--locked-tint);color:var(--locked)}
.hrow.is-void .hrow-net{color:var(--text-3)}
.p-profile .main{padding-top:16px}
.pcard-name,.pf-stat dd,.pf-total{overflow-wrap:anywhere}
.pf-main,.pf-side{min-width:0}
.pf-pos{color:var(--yes)}
.pf-neg{color:var(--no)}
.pf-gold{color:var(--gold)}
.pf-muted{color:var(--text-2);font-size:12px}
.pf-you{background:var(--gold-fill);color:#231700}
.fm-won{background:var(--yes-fill);color:#03130b}
.fm-lost{background:var(--no-tint);color:var(--no)}
.fm-void,.fm-even,.hrow.is-even .hrow-badge{background:var(--locked-tint);color:var(--locked)}
.pf-heading{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
.pf-heading h2{font-size:23px;font-style:italic;font-weight:900;letter-spacing:-.02em}
.pf-count{font:800 12.5px var(--mono);color:var(--text-2);background:var(--surface-3);border-radius:99px;padding:2px 8px}
.pf-total{font:800 13px var(--mono)}
.prow::before{content:"";position:absolute;inset:0 auto 0 0;width:4px;background:var(--edge)}
.prow-cell dd{margin:0}
@media (min-width:1000px){
  .p-profile .main{padding-top:22px}
  .pf-layout{grid-template-columns:384px minmax(0,1fr);gap:24px;align-items:start}
  .pf-side{position:sticky;top:122px}
  .plist{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .hlist{gap:8px}
}

:where(.p-leaderboard) .lb-head{margin-bottom:12px}
:where(.p-leaderboard) .lb-layout{display:grid;gap:18px}
:where(.p-leaderboard) .podium{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.14fr) minmax(0,1fr);align-items:end;gap:8px;padding-top:8px}
:where(.p-leaderboard) .pod{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center;text-decoration:none;color:var(--text)}
:where(.p-leaderboard) .pod-1{--medal:#ffc83d} .pod-2{--medal:#c3cee0} .pod-3{--medal:#d98c4c}
:where(.p-leaderboard) .pod-crown{display:inline-flex;margin-bottom:-2px;color:#ffc83d;filter:drop-shadow(0 0 10px rgba(255,200,61,.7))}
:where(.p-leaderboard) .pod-crown .i{width:30px;height:30px}
:where(.p-leaderboard) .pod-av{position:relative}
:where(.p-leaderboard) .pod-av .av{box-shadow:0 0 0 3px var(--surface),0 0 0 6px var(--medal),0 0 26px color-mix(in srgb,var(--medal) 35%,transparent)}
:where(.p-leaderboard) .pod-name{margin-top:10px;font-weight:800;font-size:13.5px;line-height:1.15}
:where(.p-leaderboard) .pod-eq{font-family:var(--mono);font-size:21px;font-weight:800;letter-spacing:-.03em}
:where(.p-leaderboard) .pod-1 .pod-eq{font-size:27px;color:var(--gold);text-shadow:0 0 18px color-mix(in srgb,var(--gold-fill) 40%,transparent)}
:where(.p-leaderboard) .pod-sub{font-size:11.5px;font-weight:700;color:var(--text-3)}
:where(.p-leaderboard) .pod .bust-chip{margin-top:3px}
:where(.p-leaderboard) .pod-step{width:100%;margin-top:8px;display:grid;place-items:center;border-radius:12px 12px 0 0;background:linear-gradient(180deg,color-mix(in srgb,var(--medal) 30%,var(--surface)),var(--surface));box-shadow:inset 0 1.5px 0 color-mix(in srgb,var(--medal) 75%,transparent);font-family:var(--mono);font-weight:900;font-style:italic;color:color-mix(in srgb,var(--medal) 70%,var(--text))}
:where(.p-leaderboard) .pod-1 .pod-step{height:78px;font-size:40px} .pod-2 .pod-step{height:56px;font-size:30px} .pod-3 .pod-step{height:42px;font-size:26px}
:where(.p-leaderboard) .bust-chip{display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 7px 0 5px;border-radius:99px;background:var(--no-tint);color:var(--no);font-family:var(--mono);font-size:11.5px;font-weight:900;white-space:nowrap}
:where(.p-leaderboard) .bust-chip .lb-skulls{display:inline-flex}
:where(.p-leaderboard) .bust-chip .i-skull{width:13px;height:13px;margin-right:-2px}
:where(.p-leaderboard) .bust-chip em{margin-left:3px;font-style:normal;font-family:var(--font);font-size:10px;letter-spacing:.06em;text-transform:uppercase}
:where(.p-leaderboard) .lb-list{display:flex;flex-direction:column;gap:8px;margin-top:10px}
:where(.p-leaderboard) .lb-cols{display:none}
:where(.p-leaderboard) .lrow{display:grid;grid-template-columns:18px 40px minmax(0,1fr) fit-content(34%);align-items:center;gap:8px;min-height:70px;padding:10px 14px 10px 10px;border-radius:14px;background:var(--surface);border:1px solid var(--line);text-decoration:none;box-shadow:var(--shadow)}
:where(.p-leaderboard) .lrow-rank{font-family:var(--mono);font-weight:800;font-size:17px;text-align:center;color:var(--text-3)}
:where(.p-leaderboard) .lrow-name{display:flex;align-items:center;gap:7px;font-weight:800;font-size:15px;flex-wrap:wrap}
:where(.p-leaderboard) .lrow-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:12px;color:var(--text-3)}
:where(.p-leaderboard) .lrow-bal{display:inline-flex;align-items:center;gap:4px;font-family:var(--mono);font-weight:700}
:where(.p-leaderboard) .lrow-bal .i-coin{width:13px;height:13px}
:where(.p-leaderboard) .lrow-r{min-width:0;text-align:right;overflow-wrap:anywhere}
:where(.p-leaderboard) .lrow-eq{display:block;font-family:var(--mono);font-size:21px;font-weight:800;letter-spacing:-.03em}
:where(.p-leaderboard) .lrow-r small{display:block;font-size:11.5px;font-weight:700;color:var(--text-3)}
:where(.p-leaderboard) .lrow.is-me{border-color:var(--gold-line);background:linear-gradient(90deg,var(--gold-tint),transparent 60%),var(--surface);box-shadow:var(--shadow),0 0 0 3px var(--gold-tint)}
:where(.p-leaderboard) .lrow.is-me .lrow-rank{color:var(--gold)}
:where(.p-leaderboard) .lrow.is-me .lrow-r small{color:var(--gold)}
:where(.p-leaderboard) .court{background:linear-gradient(160deg,color-mix(in srgb,var(--no-fill) 11%,var(--surface)),var(--surface) 60%);border-color:var(--no-line)}
:where(.p-leaderboard) .court-top{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;margin-bottom:14px}
:where(.p-leaderboard) .lb-court-title{color:var(--no)}
:where(.p-leaderboard) .court-n{font-size:12.5px;color:var(--text-2)}
:where(.p-leaderboard) .court-n b{margin-right:2px;font-family:var(--mono);font-size:22px;color:var(--text)}
:where(.p-leaderboard) .lb-reset-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
:where(.p-leaderboard) .lb-reset-list li{display:grid;grid-template-columns:minmax(0,1fr) 84px auto;align-items:center;gap:10px;font-size:13.5px;font-weight:700}
:where(.p-leaderboard) .lb-reset-player{display:flex;align-items:center;gap:8px;min-width:0}
:where(.p-leaderboard) .lb-reset-bar{appearance:none;display:block;width:100%;border:0;height:8px;border-radius:99px;background:var(--surface-3);overflow:hidden}
:where(.p-leaderboard) .lb-reset-bar::-webkit-progress-bar{background:var(--surface-3)}
:where(.p-leaderboard) .lb-reset-bar::-webkit-progress-value{background:repeating-linear-gradient(135deg,var(--no-fill) 0 6px,color-mix(in srgb,var(--no-fill) 65%,#000) 6px 12px);border-radius:99px}
:where(.p-leaderboard) .lb-reset-bar::-moz-progress-bar{background:repeating-linear-gradient(135deg,var(--no-fill) 0 6px,color-mix(in srgb,var(--no-fill) 65%,#000) 6px 12px);border-radius:99px}
:where(.p-leaderboard) .lb-reset-list b{font-family:var(--mono);color:var(--no);text-align:right}
:where(.p-leaderboard) .lb-brink{display:flex;gap:8px;align-items:flex-start;margin-top:14px;padding:10px 12px;border-radius:10px;background:var(--no-tint);font-size:13px}
:where(.p-leaderboard) .lb-brink .i{width:16px;height:16px;margin-top:1px;color:var(--no)}
:where(.p-leaderboard) .court-note{margin-top:12px;font-size:12px;color:var(--text-3)}
:where(.p-leaderboard) .lb-kicker{display:inline-flex;align-items:center;gap:6px;margin-bottom:8px;font-size:11.5px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;color:var(--hype)}
:where(.p-leaderboard) .lb-kicker .i{width:15px;height:15px}
:where(.p-leaderboard) .pod-1{grid-column:2;grid-row:1}
:where(.p-leaderboard) .pod-2{grid-column:1;grid-row:1}
:where(.p-leaderboard) .pod-3{grid-column:3;grid-row:1}
:where(.p-leaderboard) .pod-av .av{--av-size:52px}
:where(.p-leaderboard) .pod-1 .pod-av .av{--av-size:64px}
:where(.p-leaderboard) .pod-name,:where(.p-leaderboard) .pod-eq,:where(.p-leaderboard) .lrow-name,:where(.p-leaderboard) .lrow-eq,:where(.p-leaderboard) .lb-reset-player,:where(.p-leaderboard) .lb-brink{overflow-wrap:anywhere}
:where(.p-leaderboard) .pod .bust-chip{max-width:100%;height:auto;min-height:22px;padding-block:3px;flex-wrap:wrap;justify-content:center;white-space:normal}
:where(.p-leaderboard) .pod-name a,:where(.p-leaderboard) .lrow-name a{text-decoration:none}
:where(.p-leaderboard) .pod-name a:hover,:where(.p-leaderboard) .lrow-name a:hover{text-decoration:underline}
:where(.p-leaderboard) .lb-rows{display:grid;gap:8px}
:where(.p-leaderboard) .lrow .av{--av-size:40px}
:where(.p-leaderboard) .lb-you{background:var(--gold-fill);color:#2a1d00}
:where(.p-leaderboard) .lb-bust-flag{height:22px;background:var(--no-tint);color:var(--no)}
:where(.p-leaderboard) .court{border:1px solid var(--no-line);border-radius:16px;padding:16px;box-shadow:var(--shadow)}
:where(.p-leaderboard) .lb-court-title{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:900;letter-spacing:.12em;text-transform:uppercase}
:where(.p-leaderboard) .lb-reset-player .av{--av-size:28px}
@media (max-width:430px){
  :where(.p-leaderboard) .wallet{min-width:0}
  :where(.p-leaderboard) .wallet-n{overflow-wrap:anywhere}
}

@media (min-width:960px){
  :where(.p-leaderboard) .lb-layout{grid-template-columns:minmax(0,1fr) 372px;gap:24px;align-items:start}
  :where(.p-leaderboard) .podium{gap:18px;padding:22px 28px 0;border-radius:20px;border:1px solid var(--line);overflow:hidden;box-shadow:var(--shadow);background:radial-gradient(520px 240px at 50% 0%,color-mix(in srgb,var(--gold-fill) 16%,transparent),transparent 70%),var(--surface)}
  :where(.p-leaderboard) .pod-name{font-size:15px}
  :where(.p-leaderboard) .pod-eq{font-size:26px}
  :where(.p-leaderboard) .pod-1 .pod-eq{font-size:34px}
  :where(.p-leaderboard) .pod-1 .pod-step{height:92px;font-size:48px} .pod-2 .pod-step{height:66px;font-size:36px} .pod-3 .pod-step{height:48px;font-size:30px}
  :where(.p-leaderboard) .lb-cols{display:grid;grid-template-columns:18px 40px minmax(0,1fr) auto;gap:12px;padding:8px 14px 0 10px;font-size:11px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:var(--text-3)}
  :where(.p-leaderboard) .lb-cols span:nth-child(2){grid-column:2/4}
  :where(.p-leaderboard) .lb-rail{position:sticky;top:122px}
}

.res-head{display:flex;flex-direction:column;gap:14px}
.recap{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;padding:12px 16px;border-radius:16px;background:linear-gradient(120deg,var(--gold-tint),transparent 70%),var(--surface);border:1px solid var(--gold-line)}
.recap-l{font-size:11.5px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:var(--text-2)}
.recap-net{font-family:var(--mono);font-size:26px;font-weight:800;letter-spacing:-.03em}
.recap-rec{display:flex;align-items:center;gap:4px;margin-left:auto;font-family:var(--mono);font-weight:800;font-size:14px}
.recap-rec i{font-style:normal;width:22px;height:22px;margin-left:6px;border-radius:6px;display:grid;place-items:center;font-size:11px;font-weight:900}
.p-results .fw{background:var(--yes-fill);color:#03130b} .p-results .fl{background:var(--no-fill);color:#fff} .p-results .fv{background:var(--locked-tint);color:var(--locked);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--locked) 35%,transparent)}
.chips-res{margin-top:14px;margin-bottom:14px}
.res-grid{display:grid;gap:12px}
.res{position:relative;overflow:hidden;padding:16px;border-radius:18px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow)}
.res.is-won{border-color:var(--win-line)}
.res-top{position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.res-when{margin-left:auto;font-family:var(--mono);font-size:12.5px;color:var(--text-3)}
.res-q{overflow-wrap:anywhere;margin:8px 0 4px;font-size:19px;line-height:1.22;font-weight:800}
.res-q a{display:flex;align-items:center;min-height:44px;text-decoration:none;color:var(--text)}
.res-q a:hover{text-decoration:underline}
.res-by{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px;color:var(--text-2)}
.stamp{max-width:100%;overflow-wrap:anywhere;display:inline-flex;align-items:center;gap:8px;margin:14px 0 12px;padding:6px 14px 6px 10px;border-radius:10px;background:linear-gradient(90deg,var(--win-fill),#ffe490);color:#2a1d00;font-size:21px;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:-.01em;transform:rotate(-2deg);box-shadow:0 8px 24px color-mix(in srgb,var(--win-fill) 35%,transparent)}
.stamp .i{width:22px;height:22px}
.res-odds{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:8px}
.res-tile{position:relative;display:flex;flex-direction:column;padding:12px 14px;border-radius:12px;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.res-win{background:linear-gradient(150deg,color-mix(in srgb,var(--win-fill) 24%,transparent),color-mix(in srgb,var(--win-fill) 5%,transparent));box-shadow:inset 0 0 0 1.5px var(--win-fill),0 0 26px color-mix(in srgb,var(--win-fill) 22%,transparent)}
.res-ribbon{display:inline-flex;align-items:center;gap:4px;margin-bottom:4px;font-size:10px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:var(--win)}
.res-ribbon .i{width:13px;height:13px}
.res-side{font-size:13px;font-weight:900;letter-spacing:.12em;color:var(--text-2)}
.res-win.res-yes .res-side{color:var(--yes)} .res-win.res-no .res-side{color:var(--no)}
.res-px{font-family:var(--mono);font-size:34px;font-weight:800;letter-spacing:-.04em;line-height:1.05}
.res-px small{font-size:.55em;opacity:.8}
.res-mult{font-family:var(--mono);font-size:11.5px;color:var(--text-2)}
.res-lose{opacity:.55;justify-content:flex-end}
.res-lose .res-px{text-decoration:line-through;text-decoration-thickness:2px}
.res-choices{display:flex;flex-direction:column;gap:6px}
.rc-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px 9px;min-height:38px;padding:6px 12px;border-radius:10px;background:var(--surface-2);opacity:.6}
.rc-label{min-width:0;overflow-wrap:anywhere;font-weight:800;font-size:14px}
.rc-px{margin-left:auto;font-family:var(--mono);font-weight:800;font-size:15px}
.rc-row:not(.rc-win) .rc-px{text-decoration:line-through}
.rc-win{opacity:1;min-height:50px;background:linear-gradient(150deg,color-mix(in srgb,var(--win-fill) 24%,transparent),color-mix(in srgb,var(--win-fill) 5%,transparent));box-shadow:inset 0 0 0 1.5px var(--win-fill),0 0 24px color-mix(in srgb,var(--win-fill) 22%,transparent)}
.rc-win .rc-label{font-size:16px}
.rc-win .rc-px{font-size:22px}
.rc-crown{display:inline-flex;color:var(--win)} .rc-crown .i{width:20px;height:20px}
.rc-tag{padding:3px 7px;border-radius:6px;font-size:10px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;background:var(--win-fill);color:#2a1d00}
.rc-note{font-size:11.5px;color:var(--text-3)}
.void-box{margin-top:14px;padding:16px;border-radius:12px;text-align:center;background:repeating-linear-gradient(135deg,var(--surface-2) 0 12px,var(--surface-3) 12px 24px)}
.void-stamp{display:inline-block;padding:3px 14px;border:2.5px solid var(--locked);border-radius:8px;color:var(--locked);font-size:22px;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:.08em;transform:rotate(-3deg);background:var(--surface)}
.void-box p{margin-top:8px;font-size:13.5px;font-weight:700;color:var(--text-2)}
.res-paid{display:flex;align-items:center;gap:7px;margin-top:12px;font-size:13px;color:var(--text-2)}
.res-paid b{font-family:var(--mono);color:var(--win)}
.res-paid .i{width:18px;height:18px}
.you-res{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;padding:10px 14px;border-radius:12px;font-weight:800;font-size:13.5px}
.you-res span{display:flex;align-items:center;gap:7px}
.you-res .i{width:17px;height:17px}
.you-res b{font-family:var(--mono);font-size:20px}
.you-win{background:linear-gradient(90deg,var(--yes-fill),#8dffc8);color:#03130b;box-shadow:0 8px 22px color-mix(in srgb,var(--yes-fill) 28%,transparent)}
.you-loss{background:var(--no-tint);color:var(--no)}
.you-void{background:var(--locked-tint);color:var(--text-2)}
.confetti{position:absolute;inset:0;pointer-events:none;opacity:.85;
  background-image:radial-gradient(circle,var(--win-fill) 2.2px,transparent 2.8px),radial-gradient(circle,var(--yes-fill) 1.8px,transparent 2.3px),radial-gradient(circle,var(--hype-2) 1.8px,transparent 2.3px),radial-gradient(circle,#5b8cff 1.6px,transparent 2.1px);
  background-size:92px 74px,70px 96px,112px 82px,64px 112px;background-position:10px 8px,40px 30px,70px 12px,25px 60px;
  -webkit-mask-image:linear-gradient(180deg,#000,transparent 60%);mask-image:linear-gradient(180deg,#000,transparent 60%);animation:fall 7s linear infinite}
@keyframes fall{to{background-position:10px 82px,40px 126px,70px 94px,25px 172px}}

.p-results .kicker{display:inline-flex;align-items:center;gap:6px;margin-bottom:8px;font-size:11.5px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;color:var(--hype)}
.p-results .kicker .i{width:15px;height:15px}
.p-results .pill-final{background:var(--win-fill);color:#2a1d00}
.p-results .pill-upset{background:linear-gradient(90deg,var(--hype),var(--hype-2));color:#fff;box-shadow:0 0 16px color-mix(in srgb,var(--hype-2) 40%,transparent)}
.p-results .pill-fav{background:var(--surface-3);color:var(--text-2)}
.p-results .pill-void{background:var(--locked-tint);color:var(--locked);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--locked) 40%,transparent)}
.res-by .av{--av-size:20px}
.res-pos{color:var(--yes)}
.res-neg{color:var(--no)}
.res-top .pill{white-space:nowrap}
.p-results .main:has(#result-bin:checked) .res:not([data-w="bin"]),
.p-results .main:has(#result-choice:checked) .res:not([data-w="choice"]),
.p-results .main:has(#result-void:checked) .res:not([data-w="void"]){display:none}
.p-results .main:has(#result-all:checked) .res-grid:has(.res) .res-empty,
.p-results .main:has(#result-bin:checked) .res-grid:has([data-w="bin"]) .res-empty,
.p-results .main:has(#result-choice:checked) .res-grid:has([data-w="choice"]) .res-empty,
.p-results .main:has(#result-void:checked) .res-grid:has([data-w="void"]) .res-empty{display:none}
.res-empty{margin-top:16px;color:var(--text-2)}

@media (min-width:960px){
  .res-head{flex-direction:row;align-items:flex-end;justify-content:space-between}
  .recap{min-width:440px;padding:14px 18px}
  .recap-net{font-size:30px}
  .chips-res{margin-top:20px}
  .res-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;align-items:start}
  .res-featured{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,440px);grid-template-rows:auto auto auto 1fr auto;grid-template-areas:"top odds" "q odds" "by odds" "stamp odds" "paid you";column-gap:32px;padding:22px 26px}
  .res-featured .res-top{grid-area:top}
  .res-featured .res-q{grid-area:q;font-size:32px;line-height:1.08;font-style:italic;font-weight:900;letter-spacing:-.02em}
  .res-featured .res-by{grid-area:by}
  .res-featured .stamp{grid-area:stamp;justify-self:start;align-self:start;font-size:30px;margin-top:18px}
  .res-featured .res-odds,.res-featured .res-choices,.res-featured .void-box{grid-area:odds;align-self:center}
  .res-featured .res-paid{grid-area:paid;align-self:center;margin-top:12px}
  .res-featured .you-res{grid-area:you}
  .res-featured .res-px{font-size:52px}
  .res-featured.is-void{grid-template-areas:"top odds" "q odds" "by odds" ". odds" ". you";}
}

@media (prefers-reduced-motion:reduce){
  .confetti{animation:none}
}
${MARKET_PAGE_STYLES}
${RESULTS_MOTION_STYLES}
${LEADERBOARD_MOTION_STYLES}
${LOBBY_TAG_STYLES}
${LOBBY_MOTION_STYLES}
${COUNTDOWN_STYLES}
${THEME_STYLES}
${CARD_ART_STYLES}
`;
