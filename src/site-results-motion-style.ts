export const RESULTS_MOTION_STYLES = `
.p-results .stamp{
  animation:results-stamp-slam .5s ease-out;
  transform-origin:left center;
}

.p-results .pill-upset{
  animation:results-upset-shake .34s ease-in-out .5s;
}

.p-results .confetti{
  animation:results-confetti-burst .5s ease-out,fall 7s linear .5s infinite;
  transform-origin:center top;
}

@keyframes results-stamp-slam{
  from{transform:rotate(-12deg) scale(2.2);opacity:.35}
  62%{transform:rotate(1deg) scale(.94);opacity:1}
  80%{transform:rotate(-3deg) scale(1.04)}
  to{transform:rotate(-2deg) scale(1)}
}

@keyframes results-upset-shake{
  from,to{translate:0}
  25%{translate:3px}
  50%{translate:-3px}
  75%{translate:2px}
}

@keyframes results-confetti-burst{
  from{transform:scale(.2);opacity:.35}
  68%{transform:scale(1.04)}
  to{transform:scale(1);opacity:.85}
}

@media (prefers-reduced-motion:reduce){
  .p-results .stamp,
  .p-results .pill-upset,
  .p-results .confetti{
    animation:none
  }
}
`;
