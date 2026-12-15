import Link from "next/link.js";
import { Fragment } from "react";
import type { ReactNode } from "react";
import { BonyoChat } from "./(site)/bonyo-chat.tsx";
import { Bonyo } from "./bonyo.tsx";
import { EventIcon, EventsDirectory, eventsPopoverId } from "./event-links.tsx";
import { Coin, Flame, Icon } from "./site-icons.tsx";
import { Player } from "./(site)/player.tsx";
import type { ShellDisplay, TickerDisplay } from "./site-display.ts";
import { shopPath } from "./site-route.ts";

const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["shop", "Shop", shopPath],
] as const;
export type SiteTab = (typeof tabs)[number][0] | "events" | "me" | "faq" | "admin";
const desktopTabs = [tabs[0], ["events", "Events", ""], ...tabs.slice(1), ["faq", "FAQ", "/faq"]] as const;

const mobileColumns = { 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" } as const;

function Navigation({ mobile = false, current, openCount, consoleLabel, showEvents, showShop }: {
  mobile?: boolean; current?: SiteTab; openCount: number; consoleLabel?: ShellDisplay["consoleLabel"]; showEvents?: boolean; showShop?: boolean;
}) {
  const baseTabs = (mobile ? tabs : desktopTabs).filter(([name]) => (name !== "shop" || showShop) && (name !== "events" || showEvents));
  const visibleTabs = consoleLabel ? [...baseTabs, ["admin", consoleLabel, "/admin"] as const] : baseTabs;
  const columns = showShop && consoleLabel ? 5 : showShop || consoleLabel ? 4 : 3;
  return <nav className={mobile
    ? `fixed inset-x-0 bottom-0 z-30 grid ${mobileColumns[columns]} border-t border-line bg-tab-bg pb-[env(safe-area-inset-bottom)] backdrop-blur-[14px] wide:hidden`
    : "hidden wide:flex min-[1180px]:ml-[30px] wide:gap-[2px] wide:self-stretch"} aria-label="Main">
    {visibleTabs.map(([name, label, path]) => {
      const on = name === current;
      const tab = mobile
        ? `relative flex min-h-[62px] flex-col items-center justify-center gap-[3px] text-[12px] font-extrabold tracking-[.02em] no-underline [&_.i]:size-[23px] ${on
          ? `text-text [&_.i]:text-hype before:absolute before:inset-x-[30%] before:-top-px before:h-[3px] before:rounded-b-[3px] before:bg-[linear-gradient(90deg,var(--hype),var(--hype-2))] before:shadow-[0_0_14px_var(--hype)]`
          : "text-text-3"}`
        : `relative inline-flex items-center gap-2 px-2 min-[1180px]:px-3.5 text-[14.5px] font-extrabold no-underline ${on
          ? `text-text after:absolute after:inset-x-[10px] after:-bottom-px after:h-[3px] after:rounded-t-[3px] after:bg-[linear-gradient(90deg,var(--hype),var(--hype-2))] after:shadow-[0_0_12px_var(--hype)]`
          : "text-text-2 hover:text-text"}`;
      if (name === "events") return <button key={name} type="button" popoverTarget={eventsPopoverId}
        className={`${tab} cursor-pointer border-0 bg-transparent`} {...(on ? { "aria-current": "page" as const } : {})}>{label}</button>;
      return <Link key={name} href={path} className={tab} {...(on ? { "aria-current": "page" as const } : {})}>
        {mobile && name !== "faq" && <Icon name={name} />}<span>{label}</span>
        {name === "markets" && openCount > 0 && <b className={mobile
          ? "absolute top-[7px] left-[calc(50%+7px)] grid h-[18px] min-w-[18px] place-items-center rounded-[99px] bg-live px-[5px] text-[10.5px] font-black text-white shadow-[0_0_0_2px_var(--surface)]"
          : "inline-grid h-5 min-w-5 place-items-center rounded-[99px] bg-live px-1.5 text-[11px] font-black text-white"}>{openCount}</b>}
      </Link>;
    })}
  </nav>;
}

const wallet = "wallet ml-auto inline-flex min-h-11 min-w-11 shrink-0 items-center gap-[7px] max-[521px]:gap-[5px] max-[521px]:pl-1.5 max-[521px]:pr-1 rounded-[999px] border border-gold-line bg-surface py-[5px] pr-[5px] pl-2.5 no-underline [box-shadow:0_0_0_3px_var(--gold-tint),0_0_22px_color-mix(in_srgb,var(--gold-fill)_16%,transparent)] [&_.i-coin]:size-[21px]";
const walletUnit = "mr-[2px] text-[10.5px] max-[521px]:mr-0 max-[521px]:text-[9px] font-extrabold tracking-[.08em] text-text-2 uppercase";

function Wallet({ balance, player }: NonNullable<ShellDisplay["wallet"]>) {
  return <Link className={wallet} href="/me"><Coin />
    <span className="wallet-n whitespace-nowrap font-mono text-[16.5px] font-extrabold tracking-[-.02em] max-[521px]:text-[14.5px]">{balance}</span>
    <span className={`${walletUnit} max-[480px]:sr-only`}>credits</span><Player player={player} avatarOnly ring /></Link>;
}

export function LoadingWallet() {
  return <span className={wallet}><Coin /><span className={walletUnit}>Loading balance</span></span>;
}

function priceColor(color: string) {
  if (color === "yes") return "yes text-[#1ef28f]";
  if (color === "no") return "no text-[#ff5a78]";
  return `${color} before:mr-[5px] before:inline-block before:size-[7px] before:rounded-[50%] before:bg-(--c)`;
}

const tickerItem = "inline-flex items-center gap-2 border-r border-[rgba(255,255,255,.1)] pr-5 pl-3.5";
const tickerHalf = "inline-flex flex-[1_0_auto]";
const tickerBand = "h-[34px] border-t border-[rgba(255,255,255,.06)] bg-[#090c14]";
const tickerContent = "[@media(width>1240px)]:h-full [@media(width>1240px)]:border-t-0 [@media(width>1240px)]:pl-[calc((100%_-_1240px)/2_+_--spacing(6))]";

function OddsTicker({ ticker, className = "" }: { ticker?: TickerDisplay; className?: string }) {
  const { items, repeatCount } = ticker ?? { items: [], repeatCount: 0 };
  const renderMarkets = (repeated: boolean) => items.map(({ id, question, status, prices }) =>
    <Link
      key={id}
      href={`/markets/${encodeURIComponent(id)}`}
      prefetch={false}
      tabIndex={repeated ? -1 : undefined}
      className={`${tickerItem} group/ticker-link no-underline focus-visible:outline-2! focus-visible:-outline-offset-2! focus-visible:outline-white!`}
    >
      {status === "locked" ? <span className="inline-flex text-[#8a97ae] [&_.i]:size-[13px]"><Icon name="lock" /></span>
        : status === "soon" ? <span className="inline-flex text-[#ffab3d] [&_.i]:size-[13px]"><Flame /></span>
          : <i className="size-[7px] rounded-[50%] bg-[#ff2b4a] shadow-[0_0_8px_#ff2b4a]" />}
      <span className="font-bold text-[#b9c4d6] group-hover/ticker-link:text-white">{question}</span>
      {prices.map(({ text, color }) => <b key={color} className={`font-mono font-extrabold ${priceColor(color)}`}>{text}</b>)}
    </Link>);
  const repeatedMarkets = renderMarkets(true);
  const repeats = repeatCount > 0 && <span aria-hidden="true" className={`${tickerHalf} motion-reduce:hidden`}>
    {Array.from({ length: repeatCount }, (_, index) => <Fragment key={index}>{repeatedMarkets}</Fragment>)}
  </span>;
  return <div className={`${tickerBand} ${tickerContent} flex items-center overflow-hidden text-[12.5px] text-[#dde4f0] ${className}`} aria-label="Current odds">
    <span className="inline-flex h-full flex-none items-center gap-[7px] bg-live pr-[22px] pl-3.5 text-[11px] font-black tracking-[.14em] text-white uppercase [clip-path:polygon(0_0,100%_0,calc(100%-10px)_100%,0_100%)]">
      <span className="dot" />Odds
    </span>
    <div className="group min-w-0 flex-1 overflow-clip [scrollbar-width:none] [mask-image:linear-gradient(90deg,transparent,#000_18px,#000_calc(100%-28px),transparent)] motion-safe:focus-within:overflow-hidden motion-reduce:overflow-x-auto" tabIndex={0}>
      {ticker && !items.length && <span className={tickerItem}>No markets</span>}
      <div className="ticker-scroll inline-flex w-max whitespace-nowrap group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused] group-focus-visible:[animation-name:none] group-has-[:focus-visible]:[animation-name:none]">
        <span className={tickerHalf}>{renderMarkets(false)}{repeats}</span>
        <span aria-hidden="true" className={`${tickerHalf} motion-reduce:hidden`}>{repeatedMarkets}{repeats}</span>
      </div>
    </div>
  </div>;
}

const width = "mx-auto max-w-[1240px] px-4 wide:px-6";
const mascotSpace = "[--bonyo-height:94px] [--bonyo-right:4px] max-[390px]:[--bonyo-height:80px] wide:[--bonyo-height:100px] wide:[--bonyo-right:24px] [--bonyo-space:calc(var(--bonyo-height)*0.8+var(--bonyo-right)+10px)]";
const mascotTicker = "mr-[calc(max(0px,(100%_-_1240px)/2)+var(--bonyo-space)-4px)] [clip-path:polygon(0_0,100%_0,calc(100%-12px)_100%,0_100%)]";
const phoneControl = "grid size-11 shrink-0 place-items-center rounded-full border bg-surface p-0 wide:hidden";

export function SiteChrome({ page, current, display, bonyoShades, children }: {
  page: string; current?: SiteTab; display?: ShellDisplay; bonyoShades?: boolean; children?: ReactNode;
}) {
  const { theme, openCount = 0, events, canCreateEvent, wallet, ticker, viewerId, consoleLabel, showShop, bonyoChat } = display ?? {};
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  const mascot = <Bonyo shades={bonyoShades} className={`bonyo-perch absolute! ${bonyoChat ? "right-0" : "right-[var(--bonyo-right)]"} top-px isolate max-[390px]:top-[14px] before:absolute before:inset-x-[-22%] before:bottom-[-8px] before:-z-10 before:h-[62%] before:rounded-full before:bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--hype)_24%,transparent),transparent)]`} />;
  return <div className={`${page} isolate m-0 min-h-screen bg-page-glow font-sans text-[15px]/[1.45] text-text`} {...(theme ? { "data-theme": theme.name } : {})}>
    <div className={theme ? `theme-fx theme-fx-${theme.name}` : "theme-fx"} hidden={!theme} aria-hidden="true">
      <span className="snow-layer" hidden={!snow} />
    </div>
    <header className={`sticky top-0 z-30 border-b border-line bg-header-bg [backdrop-filter:saturate(1.4)_blur(14px)] ${viewerId ? mascotSpace : ""}`}>
      <div className={`${width} flex h-[60px] items-center gap-3 max-[420px]:gap-1.5 max-[390px]:gap-1 max-[390px]:pl-3 wide:h-16 ${viewerId ? "pr-[var(--bonyo-space)] wide:pr-[var(--bonyo-space)]" : ""}`}>
        <Link className="inline-flex min-h-11 min-w-11 flex-none items-center justify-center gap-2.5 max-[521px]:gap-1.5 text-text no-underline" href="/" aria-label="Monyo Markets home">
          <span className="grid size-9 place-items-center rounded-[10px] bg-[linear-gradient(135deg,var(--hype),var(--hype-2))] [box-shadow:0_0_0_1px_rgba(255,255,255,.2)_inset,0_6px_18px_rgba(138,92,255,.45)] [transform:skewX(-9deg)]" aria-hidden="true">
            <b className="text-[20px] font-black text-white italic [transform:skewX(9deg)]">M</b>
          </span>
          <span className={`flex flex-col leading-[.9] max-[575px]:hidden ${showShop && consoleLabel ? "wide:max-[1050px]:hidden" : ""}`}>
            <span className="text-[21px] max-[521px]:text-[17px] font-black tracking-[-.03em] italic">MONYO</span>
            <em className="mt-1 bg-[linear-gradient(90deg,var(--hype),var(--hype-2))] bg-clip-text text-[9.5px] max-[521px]:text-[8px] font-black tracking-[.36em] text-transparent not-italic">MARKETS</em>
          </span>
        </Link>
        <Navigation current={current} openCount={openCount} consoleLabel={consoleLabel} showEvents={Boolean(events)} showShop={showShop} />
        {events && <button type="button" aria-label="Events" popoverTarget={eventsPopoverId}
          {...(current === "events" ? { "aria-current": "page" as const } : {})}
          className={`${phoneControl} ml-auto cursor-pointer border-solid ${current === "events" ? "border-hype text-hype" : "border-line text-text-2"}`}>
          <EventIcon />
        </button>}
        <Link href="/faq" aria-label="FAQ" {...(current === "faq" ? { "aria-current": "page" as const } : {})}
          className={`${phoneControl} ${events ? "" : "ml-auto"} no-underline max-wide:[&+.wallet]:ml-0 ${current === "faq" ? "border-hype text-hype" : "border-line text-text-2"}`}>
          <svg className="size-[21px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" /><path d="M9.3 9.3a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.3-2.7 4M12 17.6v.1" />
          </svg>
        </Link>
        {wallet ? <Wallet {...wallet} /> : <LoadingWallet />}
      </div>
      <div className={`${tickerBand} contents [@media(width>1240px)]:block`}>
        <OddsTicker ticker={ticker} className={viewerId ? mascotTicker : undefined} />
      </div>
      {viewerId && <div className="pointer-events-none absolute inset-0 overflow-clip">
        <div className="relative mx-auto h-full max-w-[1240px]">
          {bonyoChat ? <BonyoChat key={viewerId}>{mascot}</BonyoChat> : mascot}
        </div>
      </div>}
    </header>
    {events && <EventsDirectory groups={events} canCreate={canCreateEvent} />}
    {children}
    <Navigation mobile current={current} openCount={openCount} consoleLabel={consoleLabel} showShop={showShop} />
  </div>;
}
