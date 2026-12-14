export const colorModePath = "/color-mode.js";
export const colorModeKey = "monyo-color-mode";
export const colorModeAttribute = "data-color-mode";
export const colorModes = ["light", "dark", "system"] as const;
export type ColorMode = typeof colorModes[number];

// Serialized into /color-mode.js, so it must not use anything outside its own body.
export function forcedColorMode(stored: string | null): "light" | "dark" | undefined {
  return stored === "light" || stored === "dark" ? stored : undefined;
}

export function storedColorMode(stored: string | null): ColorMode {
  return forcedColorMode(stored) ?? "system";
}
