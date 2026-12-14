export type InstallPath = "element" | "api" | "prompt" | "ios";

export const installStorageKeys = { snoozed: "monyo-install-snoozed", dismissed: "monyo-install-dismissed" };

export function installPath({ standalone, appleMobile, installElement, installFunction, deferredPrompt }: {
  standalone: boolean;
  appleMobile: boolean;
  installElement: boolean;
  installFunction: boolean;
  deferredPrompt: boolean;
}): InstallPath | undefined {
  if (standalone) return undefined;
  if (installElement) return "element";
  if (installFunction) return "api";
  if (deferredPrompt) return "prompt";
  if (appleMobile) return "ios";
  return undefined;
}

// The functions below are also serialized into /pwa-register.js, so they must not use anything outside their own body.
export function easternDay(now: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function readStorage(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

export function cardMayShow({ pathname, snoozedDay, dismissed, today }: {
  pathname: string;
  snoozedDay: string | null;
  dismissed: string | null;
  today: string;
}) {
  return pathname === "/" && dismissed === null && snoozedDay !== today;
}
