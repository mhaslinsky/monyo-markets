export const shopPath = "/shop";
export const faqPath = "/faq";
export const whatsNewPath = "/faq/whats-new";
export const eventRoute = /^\/events\/[^/]+$/;
export const eventEditRoute = /^\/events\/[^/]+\/edit$/;
export const notFoundTitle = "Page not found";
export const notFoundHome = "Home";

export function siteRoute(pathname: string | null, viewerId?: string) {
  const path = pathname?.replace(/\/+$/, "") || (pathname?.startsWith("/") ? "/" : "");
  if (path === "/" || path === "/create" || /^\/markets\/[^/]+$/.test(path)) return { page: "p-markets", tab: "markets" } as const;
  if (eventRoute.test(path) || eventEditRoute.test(path)) return { page: "p-markets", tab: "events" } as const;
  if (path === "/results") return { page: "p-markets p-results", tab: "results" } as const;
  if (path === "/leaderboard") return { page: "p-markets p-leaderboard", tab: "leaderboard" } as const;
  if (path === faqPath || path === whatsNewPath) return { page: "p-markets", tab: "faq" } as const;
  if (path === "/admin") return { page: "p-markets p-admin", tab: "admin" } as const;
  if (path === shopPath) return { page: "p-profile", tab: "shop" } as const;
  if (path === "/me") return { page: "p-profile", tab: "me" } as const;
  const player = /^\/players\/([^/]+)$/.exec(path);
  if (player) {
    try {
      return { page: "p-profile", tab: decodeURIComponent(player[1]) === viewerId ? "me" : undefined } as const;
    } catch {
      return { page: "p-profile", tab: undefined } as const;
    }
  }
  return { page: "p-markets", tab: undefined } as const;
}
