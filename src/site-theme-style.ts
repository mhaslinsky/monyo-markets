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
body[data-theme]{isolation:isolate}
.theme-fx{position:fixed;inset:0;pointer-events:none;z-index:-1;overflow:hidden}
${layers}{
  content:"";position:absolute;inset:-516px 0 0;
  background-image:radial-gradient(circle,#768ca6 1.8px,#a6b8ce 2.3px,transparent 3.4px),
    radial-gradient(circle,#8298b3 1.1px,#adbed2 1.7px,transparent 2.5px),
    radial-gradient(circle,#8a9fb9 1px,transparent 2px);
  background-size:118px 172px,81px 129px,63px 86px;
  background-position:9px 10px,44px 53px,15px 32px;
  animation:theme-snowfall 12s linear infinite;
}
@media (prefers-color-scheme:dark){
  ${layers}{
    background-image:radial-gradient(circle,rgba(255,255,255,.92) 1.8px,rgba(110,141,163,.26) 2.3px,transparent 3.4px),
      radial-gradient(circle,rgba(255,255,255,.75) 1.1px,rgba(110,141,163,.23) 1.7px,transparent 2.5px),
      radial-gradient(circle,rgba(255,255,255,.6) 1px,transparent 2px);
  }
}
@keyframes theme-snowfall{to{transform:translateY(516px)}}
@media (prefers-reduced-motion:reduce){
  .theme-fx{display:none}
}
`;
}

export function themeStyles(definitions: readonly SiteTheme[]): string {
  const layers = definitions.filter(({ decoration }) => decoration === "snow")
    .map(({ name }) => `.theme-fx-${name}::before`).join(",");
  return `
${accentRules(definitions, "light")}
@media (prefers-color-scheme:dark){
${accentRules(definitions, "dark")}
}
.theme-banner{padding:8px 12px;margin-bottom:12px;border-radius:10px;background:var(--gold-tint);color:var(--gold);border:1px solid var(--gold-line);font-weight:800}
@media (width < 960px){
  [data-theme].p-market .bigodds{background:${pageBackground("--base-glow-1", "--base-glow-2")};background-attachment:fixed}
}
${snowStyles(layers)}
`;
}

export const THEME_STYLES = themeStyles(themes);
