export const LOBBY_MOTION_STYLES = `
.p-markets .pill-live{animation:lobby-live-pulse 1.4s ease-in-out infinite}
@keyframes lobby-live-pulse{
  50%{box-shadow:0 0 22px 3px color-mix(in srgb,var(--live) 65%,transparent)}
}

.mkt:nth-child(3n+2){--lobby-tag-offset:0s}
.mkt:nth-child(3n){--lobby-tag-offset:.8s}
.mkt:nth-child(3n+1){--lobby-tag-offset:1.6s}
.mkt-tags > .pill{position:relative}
.mkt-tags > .pill:nth-child(1){--lobby-tag-delay:0s}
.mkt-tags > .pill:nth-child(2){--lobby-tag-delay:2.4s}
.mkt-tags > .pill:nth-child(3){--lobby-tag-delay:4.8s}
.mkt-tags > .pill::after{
  content:"";
  position:absolute;
  inset:-2px;
  border:1px solid currentColor;
  border-radius:inherit;
  opacity:0;
  pointer-events:none;
  animation:lobby-tag-wiggle 7s ease-in-out infinite;
  animation-delay:calc(var(--lobby-tag-offset, 0s) + var(--lobby-tag-delay, 0s));
}
@keyframes lobby-tag-wiggle{
  0%,9%,100%{opacity:0;transform:rotate(0)}
  2%{opacity:.65;transform:rotate(-7deg)}
  5%{opacity:.65;transform:rotate(7deg)}
  7%{opacity:.45;transform:rotate(-4deg)}
}

.p-markets .tile{isolation:isolate;overflow:hidden}
.p-markets .tile::after{
  content:"";
  position:absolute;
  inset:0;
  z-index:-1;
  background:linear-gradient(110deg,transparent 34%,color-mix(in srgb,var(--t) 20%,transparent) 50%,transparent 66%);
  transform:translateX(-100%);
  pointer-events:none;
  animation:lobby-odds-shine 5s ease-in-out infinite;
}
@keyframes lobby-odds-shine{
  0%,72%{transform:translateX(-100%)}
  96%,100%{transform:translateX(100%)}
}

.mkt.is-soon{animation:lobby-closing-throb 2.8s ease-in-out infinite}
@keyframes lobby-closing-throb{
  50%{
    border-color:var(--soon-fill);
    box-shadow:inset 0 0 0 2px var(--soon-line),inset 0 0 26px color-mix(in srgb,var(--soon-fill) 18%,transparent),
      0 0 24px color-mix(in srgb,var(--soon-fill) 24%,transparent)
  }
}

.mkt.is-locked{animation:lobby-locked-stripes 8s linear infinite}
@keyframes lobby-locked-stripes{
  to{background-position:39.598px 0}
}

@media (prefers-reduced-motion:reduce){
  .p-markets .pill-live,.mkt-tags > .pill::after,.p-markets .tile::after,.mkt.is-soon,.mkt.is-locked{animation:none}
}
`;
