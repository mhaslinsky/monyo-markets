export const SITE_SCRIPT = `
(() => {
  "use strict";

  for (const clock of document.querySelectorAll(".clock[data-close-at]")) {
    const closeAt = Date.parse(clock.dataset.closeAt);
    if (!Number.isFinite(closeAt)) continue;
    const date = clock.querySelector(".clock-when");
    const digits = Array.from(clock.querySelectorAll(".clock-cell b"));
    if (!date || digits.length !== 3) continue;

    const separator = document.createElement("i");
    separator.setAttribute("aria-hidden", "true");
    separator.textContent = ":";
    const secondsCell = document.createElement("span");
    secondsCell.className = "clock-cell clock-seconds";
    const secondsDigit = document.createElement("b");
    const secondsLabel = document.createElement("small");
    secondsLabel.textContent = "sec";
    secondsCell.append(secondsDigit, secondsLabel);
    date.before(separator, secondsCell);
    digits.push(secondsDigit);
    clock.setAttribute("role", "group");

    let lastMinute;
    function update() {
      const remaining = closeAt - Date.now();
      const seconds = Math.floor(remaining / 1000);
      const active = seconds > 0;
      clock.classList.toggle("is-final", active && remaining <= 3_600_000);
      if (!active) {
        clock.textContent = "Closed";
        clock.setAttribute("aria-label", "Closed");
        return false;
      }

      const totalMinutes = Math.floor(seconds / 60);
      const parts = [
        Math.floor(seconds / 86_400),
        Math.floor(seconds / 3600) % 24,
        totalMinutes % 60,
        seconds % 60,
      ];
      digits.forEach((digit, index) => {
        digit.textContent = String(parts[index]).padStart(2, "0");
      });
      if (totalMinutes !== lastMinute) {
        const units = ["day", "hour", "minute"];
        const duration = units.flatMap((unit, index) => {
          const value = parts[index];
          return value ? [value + " " + unit + (value === 1 ? "" : "s")] : [];
        });
        clock.setAttribute("aria-label", "Closes in " + (duration.join(" ") || "less than a minute"));
        lastMinute = totalMinutes;
      }
      return true;
    }

    if (update()) {
      const timer = setInterval(() => {
        if (!update()) clearInterval(timer);
      }, 1000);
    }
  }
})();
`;

export const HOUR = 3_600_000;

export function remainingParts(duration: number) {
  const seconds = Math.floor(Math.max(0, duration) / 1000);
  return {
    days: Math.floor(seconds / 86_400),
    hours: Math.floor(seconds / 3600) % 24,
    minutes: Math.floor(seconds / 60) % 60,
    seconds: seconds % 60,
  };
}
