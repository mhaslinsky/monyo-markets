export function isAppleMobile() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  return matchMedia("(display-mode: standalone)").matches
    || ("standalone" in navigator && navigator.standalone === true);
}
