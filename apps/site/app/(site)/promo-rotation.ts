const intervalMs = 30_000;
type PauseReason = "hover" | "focus";

export function startPromoRotation(advance: () => void) {
  const paused = new Set<PauseReason>();
  let timer: ReturnType<typeof setInterval> | undefined = setInterval(advance, intervalMs);

  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  return {
    pause(reason: PauseReason) {
      paused.add(reason);
      stop();
    },
    resume(reason: PauseReason) {
      paused.delete(reason);
      if (!paused.size && timer === undefined) timer = setInterval(advance, intervalMs);
    },
    dispose: stop,
  };
}
