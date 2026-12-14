import { colorModeAttribute, colorModeKey, forcedColorMode } from "../color-mode.ts";

function applyColorMode(key: string, attribute: string, forced: typeof forcedColorMode) {
  let stored = null;
  try {
    stored = localStorage.getItem(key);
  } catch {}
  const mode = forced(stored);
  if (mode) document.documentElement.setAttribute(attribute, mode);
}

export function GET() {
  return new Response(`(${applyColorMode})(${JSON.stringify(colorModeKey)},${JSON.stringify(colorModeAttribute)},${forcedColorMode});`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
