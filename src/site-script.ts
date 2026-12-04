export const SITE_SCRIPT = `
for (const clock of document.querySelectorAll(".clock[data-close-at]")) {
  const closeAt = Date.parse(clock.dataset.closeAt);
  if (!Number.isFinite(closeAt)) continue;

  function update() {
    const remaining = closeAt - Date.now();
    clock.classList.toggle("is-final", remaining > 0 && remaining <= 3_600_000);
    if (remaining <= 0) {
      clock.textContent = "Closed";
      return false;
    }

    const seconds = Math.floor(remaining / 1000);
    const parts = [
      Math.floor(seconds / 86_400),
      Math.floor(seconds / 3600) % 24,
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ];
    digits.forEach((digit, index) => {
      digit.textContent = String(parts[index]).padStart(2, "0");
    });
    return true;
  }

  const separator = document.createElement("i");
  separator.setAttribute("aria-hidden", "true");
  separator.textContent = ":";
  const secondsCell = document.createElement("span");
  secondsCell.className = "clock-cell clock-seconds";
  const secondsDigit = document.createElement("b");
  const secondsLabel = document.createElement("small");
  secondsLabel.textContent = "sec";
  secondsCell.append(secondsDigit, secondsLabel);
  clock.querySelector(".clock-when").before(separator, secondsCell);
  clock.removeAttribute("aria-label");
  const digits = clock.querySelectorAll(".clock-cell b");

  if (update()) {
    const timer = setInterval(() => {
      if (!update()) clearInterval(timer);
    }, 1000);
  }
}
`;
