export type InstallPath = "element" | "api" | "prompt" | "ios";

export function installPath({ standalone, dismissed, appleMobile, installElement, installFunction, deferredPrompt }: {
  standalone: boolean;
  dismissed: boolean;
  appleMobile: boolean;
  installElement: boolean;
  installFunction: boolean;
  deferredPrompt: boolean;
}): InstallPath | undefined {
  if (standalone || dismissed) return undefined;
  if (installElement) return "element";
  if (installFunction) return "api";
  if (deferredPrompt) return "prompt";
  if (appleMobile) return "ios";
  return undefined;
}

const easternDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

export function easternDay(now: number) {
  return easternDate.format(now);
}

export function snoozedToday(stored: string | null, now: number) {
  return stored === easternDay(now);
}
