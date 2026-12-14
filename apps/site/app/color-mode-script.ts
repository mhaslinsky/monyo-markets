import { createHash } from "node:crypto";
import { colorModeAttribute, colorModeKey, colorModePath, colorModes } from "./color-mode.ts";

const forcedModes = colorModes.filter(mode => mode !== "system");
export const colorModeScript = `(function(){try{var mode=localStorage.getItem(${JSON.stringify(colorModeKey)});` +
  `if(${JSON.stringify(forcedModes)}.indexOf(mode)>=0)document.documentElement.setAttribute(${JSON.stringify(colorModeAttribute)},mode)}catch(error){}})();`;
export const colorModeVersion = createHash("sha256").update(colorModeScript).digest("hex").slice(0, 12);
export const colorModeSrc = `${colorModePath}?v=${colorModeVersion}`;
