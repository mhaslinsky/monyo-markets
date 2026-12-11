export const bonyoBuyQuips = [
  "I taught you that.",
  "Bold. I respect it.",
  "Patience pays. Ask any tree.",
  "Now we wait. I'm good at waiting.",
  "Pruned to perfection.",
  "Rooting for you.",
  "That's a money tree move.",
  "I've seen worse. Not many.",
] as const;

export function pickBonyoBuyQuip(quoteId: string) {
  let hash = 2166136261;
  for (let index = 0; index < quoteId.length; index++) {
    hash = Math.imul(hash ^ quoteId.charCodeAt(index), 16777619);
  }
  return bonyoBuyQuips[(hash >>> 0) % bonyoBuyQuips.length];
}
