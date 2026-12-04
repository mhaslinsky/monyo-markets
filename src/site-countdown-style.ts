export const COUNTDOWN_STYLES = `
.clock:has(.clock-seconds) {
  gap: 3px;
}
.clock:has(.clock-seconds) .clock-cell {
  min-width: 31px;
  padding-inline: 3px;
}
.clock:has(.clock-seconds) .clock-cell b {
  font-size: 20px;
}
.clock:has(.clock-seconds)>i {
  font-size: 14px;
}

.clock:has(.clock-seconds) .clock-lead {
  width: 100%;
}

@keyframes countdown-flash {
  50% { color: #ff6868; text-shadow: 0 0 12px #b92828; }
}

@media (prefers-reduced-motion: no-preference) {
  .clock[data-close-at].is-final .clock-cell b {
    animation: countdown-flash 1s step-end infinite;
  }
}
`;
