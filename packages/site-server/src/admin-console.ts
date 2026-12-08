import { html, page } from "./site-html.ts";
import type { State } from "@monyo-markets/contract";
import type { AuthResponse } from "./site-auth-routes.ts";

export function hasAdminAccess(state: State, userId?: string) {
  return userId !== undefined && state.admins?.includes(userId) === true;
}

export function adminRefusal(): AuthResponse {
  return {
    status: 403,
    headers: { "Content-Type": "text/html; charset=utf-8" },
    body: page("Monyo Markets", html`<p>Admin access required.</p><a href="/">Markets</a>
      <form method="post" action="/auth/logout"><button>Sign out</button></form>`),
  };
}

export function recentAdminAudit(state: State) {
  return (state.auditLog ?? []).toSorted((left, right) => right.at.localeCompare(left.at)).slice(0, 30);
}
