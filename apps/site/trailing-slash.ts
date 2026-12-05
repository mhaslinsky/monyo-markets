export const trailingSlashRoute = "/trailing-slash";
export const trailingSlashLocationHeader = "x-monyo-trailing-slash-location";

export function decodeLocalPath(pathname: string): string | null {
  try {
    const decoded = decodeURIComponent(pathname);
    return /^\/(?![/\\])/.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}
