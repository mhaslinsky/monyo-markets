export const bonyoFallback = "I lost my train of thought. Try again.";
export const bonyoBodyLimit = 8 * 1024;
export const bonyoMessageLimit = 500;
export const bonyoHistoryLimit = 6;

export type BonyoTurn = { role: "player" | "bonyo"; text: string };
