import { themes } from "./site-themes.ts";

function accentRules(scheme: "light" | "dark"): string {
  return themes.map((theme) => {
    const declarations = Object.entries(theme[scheme]).map(([token, value]) => `${token}:${value};`).join("");
    return `[data-theme="${theme.name}"]:is(.p-markets,.p-profile){${declarations}}`;
  }).join("\n");
}

const snowLayers = themes.filter(({ decoration }) => decoration === "snow")
  .map(({ name }) => `.theme-fx-${name}`).join(",");

export const THEME_STYLES = `
${accentRules("light")}
@media (prefers-color-scheme:dark){
${accentRules("dark")}
}
body[data-theme]{isolation:isolate}
.theme-fx{position:fixed;inset:0;pointer-events:none;z-index:-1}
.theme-banner{padding:8px 12px;margin-bottom:12px;border-radius:10px;background:var(--gold-tint);color:var(--gold);border:1px solid var(--gold-line);font-weight:800}
${snowLayers}{
  background-image:radial-gradient(circle,rgba(255,255,255,.92) 1.8px,rgba(110,141,163,.26) 2.3px,transparent 3.4px),
    radial-gradient(circle,rgba(255,255,255,.75) 1.1px,rgba(110,141,163,.23) 1.7px,transparent 2.5px),
    radial-gradient(circle,rgba(255,255,255,.6) 1px,transparent 2px);
  background-size:118px 172px,81px 133px,63px 102px;
  background-position:9px 10px,44px 53px,15px 32px;
  animation:theme-snowfall 12s linear infinite;
}
@media (prefers-color-scheme:light){
  ${snowLayers}{
    background-image:radial-gradient(circle,#768ca6 1.8px,#a6b8ce 2.3px,transparent 3.4px),
      radial-gradient(circle,#8298b3 1.1px,#adbed2 1.7px,transparent 2.5px),
      radial-gradient(circle,#8a9fb9 1px,transparent 2px);
  }
}
@keyframes theme-snowfall{to{background-position:127px 526px,125px 319px,78px 134px}}
@media (prefers-reduced-motion:reduce){
  .theme-fx{display:none}
}
`;
