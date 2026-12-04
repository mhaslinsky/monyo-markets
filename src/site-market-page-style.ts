export const MARKET_PAGE_STYLES = `
.mk-layout{display:grid;gap:14px;overflow-wrap:anywhere}
.mk-layout .crumbs{display:flex;align-items:center;justify-content:space-between;margin:-6px 0 -8px}
.mk-back{display:inline-flex;align-items:center;min-height:44px;padding-right:12px;text-decoration:none;font-weight:800;font-size:14px;color:var(--text-2)}
.mk-q{font-size:29px;line-height:1.08;font-weight:900;font-style:italic;letter-spacing:-.025em}
.mk-meta{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;margin-top:14px}
.mk-creator{display:inline-flex;align-items:center;gap:10px;min-height:48px;padding:6px 10px 6px 6px;border-radius:14px;background:var(--surface);border:1px solid var(--line)}
.mk-creator .av{width:36px;height:36px}
.mk-creator small,.clock-lead{display:block;font-size:11px;color:var(--text-2);font-weight:800;text-transform:uppercase;letter-spacing:.08em}
.mk-creator b{display:block;font-size:14.5px}
.mk-closed{display:flex;align-items:center;gap:6px;color:var(--text-2)}
.p-market .clock-calm .clock-cell{box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}
.p-market .clock-calm .clock-cell b{color:#eef2f8;text-shadow:none}
.p-market .clock-calm .clock-cell small{color:#8d98ab}
.p-market .clock-calm>i{color:var(--text-3)}
.mk-void{margin-top:16px;padding:16px;border:1px solid var(--line-2);border-radius:12px;background:var(--locked-tint)}
.mk-void strong{display:block;font-size:18px}
.mk-void p{color:var(--text-2)}
.bigodds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:16px}
.bigodds .tile-lg{padding-inline:12px;min-height:86px;gap:5px}
.bigodds .tile-px{font-size:clamp(19px,5.7vw,32px)}
.bigodds .bar{height:12px}
.bigodds .ch-row{min-height:44px}
.bigodds .ch-px{font-size:21px}
.crowd{grid-column:1/-1;font-size:13px;color:var(--text-2)}
.crowd b{color:var(--yes)}
.mk-story,.mk-rail,.mk-mobile-stats,.mk-desktop-stats{display:grid;gap:14px;min-width:0}
.mk-desktop-stats{display:none}
.mk-action p{display:none}
.mk-action .btn{width:100%}
.mk-card{padding:16px;border-radius:16px;border:1px solid var(--line);background:var(--surface);box-shadow:var(--shadow);min-width:0}
.mk-card h2{font-size:12px;font-weight:900;line-height:1.2;letter-spacing:.13em;text-transform:uppercase;color:var(--text-2);margin:0 0 12px}
.mk-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.mk-card-head h2{margin:0}
.mk-card-head>span:not(.pill){font-size:12px}
.mypos{border-color:var(--gold-line);background:linear-gradient(160deg,var(--gold-tint),transparent 60%),var(--surface)}
.mypos-main{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap}
.mypos-main+.mypos-main{margin-top:12px}
.position-side,.mypos-shares{color:var(--c,var(--text))}
.position-side.yes,.mypos-shares.yes{color:var(--yes)}
.position-side.no,.mypos-shares.no{color:var(--no)}
.position-side{font-size:11px;font-weight:900;padding:2px 8px;border-radius:99px;background:color-mix(in srgb,currentColor 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 45%,transparent)}
.mypos-shares b{display:block;font:800 42px/1 var(--mono);letter-spacing:-.04em}
.mypos-shares span,.mypos dt,.mk-details dt{font-size:11px;font-weight:800;color:var(--text-2);text-transform:uppercase;letter-spacing:.08em}
.mypos dl{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0}
.mypos dd{margin:2px 0 0;font:800 21px var(--mono)}
.mypos-pay{color:var(--gold)}
.mypos-outcomes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:14px}
.mypos-outcomes>div,.mypos-net{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:9px 10px;border-radius:10px;background:var(--surface-2);font-size:12px;font-weight:800}
.mypos-outcomes b,.mypos-net b{font:800 17px var(--mono)}
.mypos-outcomes b,.mypos-net b{white-space:nowrap;flex-shrink:0}
.mypos-outcomes>div:has(.positive){background:var(--yes-tint);color:var(--yes)}
.mypos-outcomes>div:has(.negative){background:var(--no-tint);color:var(--no)}
.mypos-outcomes .positive{color:var(--yes)}
.mypos-outcomes .negative{color:var(--no)}
.mypos-net{margin-top:14px}
.rule-q{margin:0;padding:12px 14px;border-left:3px solid var(--hype);background:var(--surface-2);border-radius:0 10px 10px 0;font-size:15px;line-height:1.5;font-weight:600;white-space:pre-wrap}
.rule-list,.cant-list,.chart-key{list-style:none;padding:0}
.rule-list{margin:14px 0 0;display:grid;gap:10px}
.rule-list li{display:flex;gap:10px;align-items:flex-start;font-size:14px;color:var(--text-2)}
.rule-list .i{width:18px;height:18px;color:var(--text-3);margin-top:1px}
.cant{margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}
.cant h3{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:var(--no)}
.cant p{margin-top:6px;color:var(--text-2)}
.cant-list{margin:10px 0 0;display:flex;flex-wrap:wrap;gap:8px}
.cant-list li{display:flex;align-items:center;gap:10px;padding:6px 14px 6px 6px;border-radius:99px;background:var(--no-tint);box-shadow:inset 0 0 0 1px var(--no-line);font-size:14px}
.chart-box{position:relative;border-radius:12px;background:linear-gradient(180deg,var(--surface-2),transparent);overflow:hidden}
.odds-graph{width:100%;display:block;height:170px}
.chart-guide,.chart-trace,.chart-now{fill:none;vector-effect:non-scaling-stroke}
.chart-guide{stroke:var(--line-2);stroke-dasharray:3 3}
.chart-trace,.chart-now{stroke:var(--c);stroke-width:2}
.chart-now{stroke-dasharray:2 4;opacity:.65}
.trade-point,.chart-current{fill:var(--c)}
.odds-graph .yes,.chart-key .yes{--c:var(--yes)}
.guide-label{position:absolute;left:7px;transform:translateY(-100%);font:11px var(--mono);color:var(--text-2)}
.guide-75{top:calc(170px * 52 / 184)} .guide-50{top:calc(170px * 92 / 184)} .guide-25{top:calc(170px * 132 / 184)}
.chart-key{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0;padding:4px 8px 8px}
.chart-key li{display:flex;align-items:center;gap:5px;font-size:12px}
.chart-key li span{width:8px;height:8px;border-radius:50%;background:var(--c)}
.chart-now-label{position:absolute;top:0;right:8px;pointer-events:none}
.chart-now-label rect{fill:var(--surface);stroke:var(--line)}
.chart-now-label text{fill:var(--text);font:800 12px var(--mono)}
.chart-empty{position:absolute;left:12px;bottom:6px;padding:6px 10px;border-radius:8px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);font-size:13px;font-weight:700;color:var(--text-2)}
.split2{display:grid;gap:10px}
.split2-row{display:grid;grid-template-columns:minmax(48px,1fr) minmax(0,2fr) auto 38px;align-items:center;gap:8px;font-size:13px}
.split2-row b,.split2-row>span:last-child{text-align:right;font-family:var(--mono)}
.split2-bar{width:100%;height:10px;border-radius:99px;background:var(--surface-3);overflow:hidden}
.mk-details{display:grid;margin:0}
.mk-details>div{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:10px 0;border-top:1px solid var(--line);font-size:13.5px}
.mk-details dd{margin:0;font-weight:700;text-align:right}
@media (min-width:960px){
  .mk-layout{grid-template-columns:minmax(0,1fr) minmax(300px,380px);column-gap:24px;align-items:start}
  .mk-layout .crumbs,.mk-hero,.mk-story{grid-column:1}
  .mk-layout .crumbs{grid-row:1}
  .mk-hero{grid-row:2;padding:26px 28px 24px;border-radius:20px;border:1px solid var(--line);box-shadow:var(--shadow);
    background:radial-gradient(560px 280px at 0% 0%,color-mix(in srgb,var(--hype) 18%,transparent),transparent 70%),var(--surface)}
  .mk-story{grid-row:3}
  .mk-rail{grid-column:2;grid-row:1 / span 3;position:sticky;top:122px}
  .mk-action{padding:16px;border:1px solid var(--line);border-radius:16px;background:radial-gradient(320px 160px at 50% 0%,color-mix(in srgb,var(--hype) 22%,transparent),transparent 70%),var(--surface)}
  .mk-action p{display:block;margin-top:10px;text-align:center;font-size:12px;color:var(--text-2)}
  .mk-desktop-stats{display:grid}
  .mk-mobile-stats{display:none}
  .mk-q{font-size:40px}
  .mk-meta{justify-content:space-between}
  .bigodds{gap:14px;margin-top:22px}
  .bigodds .tile-lg{min-height:108px;padding:18px 22px}
  .bigodds .tile-px{font-size:clamp(28px,4vw,54px)}
  .bigodds .tile-side{font-size:16px}
  .odds-graph{height:200px}
  .guide-75{top:calc(200px * 52 / 184)} .guide-50{top:calc(200px * 92 / 184)} .guide-25{top:calc(200px * 132 / 184)}
}
`;
