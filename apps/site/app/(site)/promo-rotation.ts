const intervalMs = 15_000;
type PauseReason = "hover" | "focus" | "manual" | "reduced-motion";
type MotionPreference = Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;

export function startPromoRotation(advance: () => void, motion?: MotionPreference, manualPause = false) {
  const paused = new Set<PauseReason>();
  let timer: ReturnType<typeof setInterval> | undefined;

  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  function pause(reason: PauseReason) {
    paused.add(reason);
    stop();
  }

  function resume(reason: PauseReason) {
    paused.delete(reason);
    if (!paused.size && timer === undefined) timer = setInterval(advance, intervalMs);
  }

  function updateMotion() {
    if (motion?.matches) pause("reduced-motion");
    else resume("reduced-motion");
  }

  if (manualPause) pause("manual");
  updateMotion();
  motion?.addEventListener("change", updateMotion);
  return {
    pause,
    resume,
    setManualPause(value: boolean) {
      if (value) pause("manual");
      else resume("manual");
    },
    dispose() {
      stop();
      motion?.removeEventListener("change", updateMotion);
    },
  };
}
