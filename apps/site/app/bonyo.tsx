import { BonyoIdle } from "./bonyo-idle.tsx";

function Seasons() {
  return <svg viewBox="0 0 158 200" className="pointer-events-none absolute inset-0 size-full overflow-visible motion-safe:group-data-playing/bonyo-idle:invisible" focusable="false">
    <path className="bonyo-snowcap" transform="translate(1 15) scale(.40)" d="M104 55c32-26 84-49 121-47 9 1 15 5 15 10-17-3-27 12-41 12-12 1-19-1-30 8-7 8-17 13-27 10-11-4-20 14-38 7Z"
      fill="#f6fbff" stroke="#cfe4ff" strokeWidth="2" />
    <g className="bonyo-santa-hat" transform="translate(-20 7) scale(.48)">
      <path d="M134 40c11-21 27-34 52-37 28-4 46 9 51 27-12-6-22-8-28 4l-71 17Z" fill="#d82d44" />
      <path d="M132 45c21-12 49-19 77-18l3 14c-27 0-54 8-75 19Z" fill="#fff5ee" />
      <circle cx="239" cy="31" r="10" fill="#fff5ee" />
    </g>
    <g className="bonyo-petals" transform="translate(-5 0) scale(.43)" fill="#ff96bc">
      <ellipse cx="78" cy="62" rx="9" ry="5" transform="rotate(-28 78 62)" />
      <ellipse cx="282" cy="53" rx="10" ry="5" transform="rotate(35 282 53)" />
      <ellipse cx="63" cy="120" rx="7" ry="4" transform="rotate(42 63 120)" />
    </g>
    <g className="bonyo-leaves" transform="translate(-3 0) scale(.45)" fill="#f48c38">
      <path d="M55 65q14-15 25 5-17 10-25-5Zm217-17q18-6 21 14-19 3-21-14Zm18 69q12-18 27-3-13 15-27 3Z" />
    </g>
  </svg>;
}

export function Bonyo({ shades = false, face = false, className = "" }: { shades?: boolean; face?: boolean; className?: string }) {
  const drawing = <span className={`bonyo relative block aspect-[4/5] h-[var(--bonyo-height,100px)] shrink-0 select-none ${className}`} aria-hidden="true">
    {shades ? <>
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/bonyo-shades-still.webp" />
        <img className="absolute inset-0 size-full" src="/bonyo-shades.webp" alt="" width={158} height={200} draggable={false} />
      </picture>
      {!face && <span className="absolute inset-0 motion-safe:animate-bonyo-reveal"><Seasons /></span>}
    </> : <BonyoIdle><Seasons /></BonyoIdle>}
  </span>;
  return face ? <span className="relative block size-[46px] shrink-0 overflow-hidden rounded-full bg-[radial-gradient(circle_at_50%_35%,color-mix(in_srgb,var(--hype)_20%,var(--surface)),var(--surface-2)_75%)] shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--hype)_40%,var(--line))] [&>.bonyo]:absolute [&>.bonyo]:top-[-37px] [&>.bonyo]:left-[-42px] [&>.bonyo]:[--bonyo-height:158px]">{drawing}</span> : drawing;
}
