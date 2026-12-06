export function requestUrl(target: string | undefined, origin: string) {
  if (!target || !target.startsWith("/") || /^\/[\\/]/.test(target) || /[\x00-\x20\x7f#]/.test(target)) {
    throw new Error("Malformed request URL");
  }
  return new URL(target, origin);
}
