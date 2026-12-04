export const LEADERBOARD_MOTION_STYLES = `
@keyframes lb-step-rise {
  from { clip-path: inset(100% 0 0); }
  to { clip-path: inset(0); }
}
@keyframes lb-crown-bob {
  50% { transform: translateY(-4px); }
}
@keyframes lb-row-glow {
  50% { box-shadow: var(--shadow), 0 0 0 3px var(--gold-tint), 0 0 14px var(--gold-tint); }
}
@keyframes lb-gavel-strike {
  from { transform: rotate(-30deg); }
  to { transform: rotate(0deg); }
}
@keyframes lb-court-shake {
  25% { transform: translateX(3px); }
  60% { transform: translateX(-2px); }
}

:where(.p-leaderboard) .pod-step {
  position: relative;
  background: none;
  box-shadow: none;
}
:where(.p-leaderboard) .pod-step::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(180deg,color-mix(in srgb,var(--medal) 30%,var(--surface)),var(--surface));
  box-shadow: inset 0 1.5px 0 color-mix(in srgb,var(--medal) 75%,transparent);
  animation:lb-step-rise 420ms ease-out var(--lb-step-delay, 0ms) backwards;
}
:where(.p-leaderboard) .pod-step b { position: relative; }
:where(.p-leaderboard) .pod-2 { --lb-step-delay: 150ms; }
:where(.p-leaderboard) .pod-1 { --lb-step-delay: 300ms; }
:where(.p-leaderboard) .pod-crown {
  animation:lb-crown-bob 2600ms ease-in-out infinite;
}
:where(.p-leaderboard) .lrow.is-me {
  animation:lb-row-glow 3200ms ease-in-out infinite;
}
:where(.p-leaderboard) .lb-gavel-arm {
  transform-origin: 5px 19px;
  animation:lb-gavel-strike 280ms ease-in 540ms backwards;
}
:where(.p-leaderboard) .court {
  position: relative;
  border-color: transparent;
}
:where(.p-leaderboard) .court::after {
  content: "";
  position: absolute;
  inset: -1px;
  border: 1px solid var(--no-line);
  border-radius: inherit;
  pointer-events: none;
  animation:lb-court-shake 220ms ease-out 820ms;
}

@media (prefers-reduced-motion:reduce) {
  :where(.p-leaderboard) .pod-step::before,
  :where(.p-leaderboard) .pod-crown,
  :where(.p-leaderboard) .lrow.is-me,
  :where(.p-leaderboard) .lb-gavel-arm,
  :where(.p-leaderboard) .court::after {animation:none}
}
`;
