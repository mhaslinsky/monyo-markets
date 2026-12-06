export const authTime = Date.parse("2026-12-01T12:00:00Z");
export const authNonce = "fixture-nonce";
export const authOrigin = "https://fixture.example";
export const authSecret = "fixture session secret".repeat(2);
export const slack = {
  clientId: "client", clientSecret: "secret", teamId: "T123", redirectUri: authOrigin + "/auth/callback",
};

export function slackToken(nonce: string | null, claims = {}) {
  const payload = Buffer.from(JSON.stringify({
    iss: "https://slack.com", aud: slack.clientId, exp: authTime / 1000 + 60, nonce,
    "https://slack.com/team_id": slack.teamId, "https://slack.com/user_id": "U123", ...claims,
  })).toString("base64url");
  return Response.json({ ok: true, id_token: `header.${payload}.signature` });
}

export async function fixtureSlackFetch(input: Parameters<typeof fetch>[0], options?: RequestInit) {
  if (String(input) !== "https://slack.com/api/openid.connect.token" || !(options?.body instanceof URLSearchParams)) {
    throw new Error("Unexpected fixture fetch");
  }
  const code = options.body.get("code");
  return slackToken(authNonce, code === "nonmember" ? { "https://slack.com/user_id": "U456" } : {});
}
