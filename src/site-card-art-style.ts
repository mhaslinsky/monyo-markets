export const CARD_ART_STYLES = `
.market-sleeve{
  display:grid;grid-template-columns:minmax(0,1fr) clamp(78px,23%,156px);align-items:center;gap:10px;
  min-width:0;padding:12px 14px 12px 16px;border-radius:14px;overflow:hidden;
  background:#211444;
  color:#fff;
}
@supports (color: color-mix(in srgb,#000,#fff)){
  .market-sleeve{
    background:linear-gradient(90deg,#211444 4%,#211444aa 38%,transparent 76%),
      radial-gradient(circle at center,#f0ccff48 .7px,transparent 1px) right center/6px 6px repeat,
      linear-gradient(104deg,#211444 12%,color-mix(in srgb,var(--hype) 68%,#261543) 78%,#824d88);
  }
}
.market-sleeve .mk-q,.market-sleeve .feature-q{text-wrap:balance;overflow-wrap:anywhere}
.market-sleeve .feature-q{margin:8px 0 0}
.market-sleeve .feature-kicker{color:#f8d8b6}
.market-sleeve .feature-q a{color:inherit}
.market-art{
  display:block;width:100%;height:auto;transform:rotate(-10deg);
  fill:none;stroke:#231535;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round;
  filter:drop-shadow(3px 6px 0 #170c3970) drop-shadow(0 0 1px #f8e8fe);
}
.market-art .art-vinyl{fill:#212033;stroke:#120d21}
.market-art .art-grooves{stroke:#d3baf77d;stroke-width:1.1}
.market-art .art-shine{stroke:#d8b7f0;stroke-width:3}
.market-art .art-cream{fill:#fff3ca}
.market-art .art-gold{fill:#ffcf68}
.market-art .art-orange{fill:#ff9a65}
.market-art .art-pink{fill:#f991c7}
.market-art .art-purple{fill:#c4a3ff}
.market-art .art-ice{fill:#a2e9f2}
.market-art .art-brown{fill:#b87562}
.market-art .art-line{stroke-width:3.5}
.market-art .art-detail{stroke:#fff8e8;stroke-width:2.4}
.market-art .art-spark{stroke:#ffe2a0;stroke-width:4}

@media (min-width:960px){
  .market-sleeve{gap:18px;padding:14px 22px}
  .mk-hero>.market-sleeve{margin:-16px -18px 0}
}
`;
