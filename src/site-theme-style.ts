import { themes } from "./site-themes.ts";
import type { SiteTheme } from "./site-themes.ts";

export function pageBackground(firstGlow: string, secondGlow: string): string {
  return [
    `radial-gradient(900px 520px at 0% -6%,var(${firstGlow}),transparent 62%)`,
    `radial-gradient(760px 460px at 106% 2%,var(${secondGlow}),transparent 60%)`,
    "var(--bg)",
  ].join(",");
}

function accentRules(definitions: readonly SiteTheme[], scheme: "light" | "dark"): string {
  return definitions.map((theme) => {
    const declarations = Object.entries(theme[scheme]).map(([token, value]) => `${token}:${value};`).join("");
    return `[data-theme="${theme.name}"]:is(.p-markets,.p-profile){${declarations}}`;
  }).join("\n");
}

function snowStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}{
  inset:-516px 0 0;
  background-image:radial-gradient(circle,#768ca6 1.8px,#a6b8ce 2.3px,transparent 3.4px),
    radial-gradient(circle,#8298b3 1.1px,#adbed2 1.7px,transparent 2.5px),
    radial-gradient(circle,#8a9fb9 1px,transparent 2px);
  background-size:118px 172px,81px 129px,63px 86px;
  background-position:9px 10px,44px 53px,15px 32px;
}
@media (prefers-color-scheme:dark){
  ${layers}{
    background-image:radial-gradient(circle,rgba(255,255,255,.92) 1.8px,rgba(110,141,163,.26) 2.3px,transparent 3.4px),
      radial-gradient(circle,rgba(255,255,255,.75) 1.1px,rgba(110,141,163,.23) 1.7px,transparent 2.5px),
      radial-gradient(circle,rgba(255,255,255,.6) 1px,transparent 2px);
  }
}
`;
}

function lightSnowStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}{
  --snow-distance:244px;--snow-duration:19s;
  inset:-244px 0 0;
  background-image:radial-gradient(circle,#728eaf 1px,transparent 1.8px),
    radial-gradient(circle,#91acc8 .7px,transparent 1.5px);
  background-size:181px 244px,229px 244px;
  background-position:18px 12px,104px 126px;
}
@media (prefers-color-scheme:dark){
  ${layers}{
    background-image:radial-gradient(circle,rgba(209,233,255,.86) 1px,transparent 1.8px),
      radial-gradient(circle,rgba(179,216,250,.68) .7px,transparent 1.5px);
  }
}
`;
}

function petalStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}{
  inset:-280px -120px 0;
  --petal-edge:#bc618a;--petal-center:#e5a1bd;
  background-image:radial-gradient(ellipse 4px 2.5px at 28px 42px,var(--petal-center),var(--petal-edge) 72%,transparent),
    radial-gradient(ellipse 2.2px 3.8px at 116px 177px,var(--petal-center),var(--petal-edge) 72%,transparent);
  background-size:210px 280px;
  animation:theme-petals 24s linear infinite;
}
@media (prefers-color-scheme:dark){
  ${layers}{--petal-edge:#b76994;--petal-center:#ffd2e5}
}
@keyframes theme-petals{
  30%{transform:translate(46px,84px)}
  70%{transform:translate(-36px,196px)}
  to{transform:translateY(280px)}
}
`;
}

function glareStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}{
  inset:-34vh -24vw auto;height:95vh;
  background:radial-gradient(ellipse at 48% 25%,rgba(255,188,52,.38),transparent 62%);
  animation:theme-glare 21s ease-in-out infinite alternate;
}
@media (prefers-color-scheme:dark){
  ${layers}{background:radial-gradient(ellipse at 48% 25%,rgba(255,208,103,.25),transparent 62%)}
}
@keyframes theme-glare{
  from{transform:translateX(-18vw)}
  to{transform:translate(18vw,12vh)}
}
`;
}

function leafStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}{
  inset:-320px -100px 0;
  --leaf-orange:#b96a2f;--leaf-red:#ad4948;
  background-image:radial-gradient(ellipse 6px 2.8px at 34px 68px,var(--leaf-orange) 78%,transparent),
    radial-gradient(ellipse 2.8px 5px at 168px 231px,var(--leaf-red) 76%,transparent);
  background-size:238px 320px;
  animation:theme-leaves 18s linear infinite;
}
@media (prefers-color-scheme:dark){
  ${layers}{--leaf-orange:#e99c53;--leaf-red:#e17867}
}
@keyframes theme-leaves{
  38%{transform:translate(-58px,122px)}
  72%{transform:translate(36px,230px)}
  to{transform:translateY(320px)}
}
`;
}

function fireworksStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}::before,${layers}::after{
  content:"";position:absolute;width:92px;height:92px;border-radius:50%;
  border:2px dashed #8c6109;box-shadow:0 0 0 11px rgba(130,93,14,.23),inset 0 0 0 10px rgba(130,93,14,.24);
  animation:theme-fireworks-burst 6s ease-out infinite;
}
${layers}::before{top:23%;left:max(-24px,-2vw);animation-delay:-1.2s}
${layers}::after{top:42%;right:max(-24px,-2vw);border-color:#647089;box-shadow:0 0 0 9px rgba(87,100,128,.24);animation-delay:-4.2s}
@media (prefers-color-scheme:dark){
  ${layers}::before{border-color:#ffd572;box-shadow:0 0 0 11px rgba(255,213,114,.32),inset 0 0 0 10px rgba(255,213,114,.26)}
  ${layers}::after{border-color:#d4e0f4;box-shadow:0 0 0 9px rgba(212,224,244,.32)}
}
@keyframes theme-fireworks-burst{
  0%{opacity:0;transform:scale(.12)}
  12%{opacity:.7}
  50%,100%{opacity:0;transform:scale(2.15)}
}
`;
}

function heartsStyles(layers: string): string {
  if (!layers) return "";
  return `
${layers}::before,${layers}::after{
  content:"";position:absolute;bottom:0;width:28px;height:26px;
  clip-path:path("M14 25C11 22 0 15 0 8A7.6 7.6 0 0 1 14 4A7.6 7.6 0 0 1 28 8C28 15 17 22 14 25Z");
  animation:theme-hearts-rise 14s linear infinite;
}
${layers}::before{left:clamp(6px,1.4vw,28px);background:#aa2553;animation-delay:-3s}
${layers}::after{right:clamp(6px,1.4vw,28px);background:#c33144;animation-delay:-9s}
@media (prefers-color-scheme:dark){
  ${layers}::before{background:#ff8abb}
  ${layers}::after{background:#ff768e}
}
@keyframes theme-hearts-rise{
  0%{opacity:0;transform:translateY(24px) rotate(-16deg) scale(.8)}
  18%,80%{opacity:.52}
  100%{opacity:0;transform:translateY(-100vh) rotate(16deg) scale(1.35)}
}
`;
}

function decorationStyles(definitions: readonly SiteTheme[]): string {
  const namesFor = (kind: NonNullable<SiteTheme["decoration"]>) => definitions.filter(({ decoration }) => decoration === kind)
    .map(({ name }) => `.theme-fx-${name}`);
  const selectors = (kind: NonNullable<SiteTheme["decoration"]>) => namesFor(kind).map((selector) => `${selector}::before`).join(",");
  const christmasSnow = selectors("snow");
  const winterSnow = selectors("light-snow");
  const fireworks = namesFor("fireworks");
  const hearts = namesFor("hearts");
  const snowLayers = [christmasSnow, winterSnow].filter(Boolean).join(",");
  if (!definitions.some(({ decoration }) => decoration !== null)) return "";
  return `
body[data-theme]{isolation:isolate}
.theme-fx{position:fixed;inset:0;pointer-events:none;z-index:-1;overflow:hidden}
.theme-fx::before{content:"";position:absolute}
${snowLayers ? `
${snowLayers}{animation:theme-snowfall var(--snow-duration,12s) linear infinite}
@keyframes theme-snowfall{to{transform:translateY(var(--snow-distance,516px))}}
` : ""}
${snowStyles(christmasSnow)}
${lightSnowStyles(winterSnow)}
${petalStyles(selectors("petals"))}
${glareStyles(selectors("sun-glare"))}
${leafStyles(selectors("leaves"))}
${fireworksStyles(fireworks.length ? `:is(${fireworks.join(",")})` : "")}
${heartsStyles(hearts.length ? `:is(${hearts.join(",")})` : "")}
@media (prefers-reduced-motion:reduce){
  .theme-fx{display:none}
}
`;
}

export function themeStyles(definitions: readonly SiteTheme[]): string {
  return `
${accentRules(definitions, "light")}
@media (prefers-color-scheme:dark){
${accentRules(definitions, "dark")}
}
.theme-banner{padding:8px 12px;margin-bottom:12px;border-radius:10px;background:var(--gold-tint);color:var(--gold);border:1px solid var(--gold-line);font-weight:800}
@media (width < 960px){
  .p-market .bigodds{background:${pageBackground("--base-glow-1", "--base-glow-2")};background-attachment:fixed}
}
${decorationStyles(definitions)}
`;
}

export const THEME_STYLES = themeStyles(themes);
