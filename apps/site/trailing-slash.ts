export const trailingSlashRoute = "/trailing-slash";
export const trailingSlashLocationHeader = "x-monyo-trailing-slash-location";

export function decodeLocalPath(pathname: string): string | null {
  try {
    const decoded = decodeURIComponent(pathname);
    // Browsers can strip control characters while parsing a redirect URL.
    if (!decoded.startsWith("/") || decoded.startsWith("//") || /[\x00-\x1f\x7f\s\\]/u.test(decoded)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
