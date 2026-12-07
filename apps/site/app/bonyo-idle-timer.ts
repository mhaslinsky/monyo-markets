const firstDelay = 8_000;
const minGap = 25_000;
const maxGap = 60_000;

export type BonyoClip = "idle" | "coin-flip";

export function createBonyoIdleTimer(
  setPlaying: (clip: BonyoClip | null) => void,
  pick = Math.random,
) {
  let remaining = firstDelay;
  let due = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let playing = false;
  let allowed = false;

  function schedule() {
    due = Date.now() + remaining;
    timer = setTimeout(() => {
      timer = undefined;
      playing = true;
      setPlaying(pick() < 0.5 ? "idle" : "coin-flip");
    }, remaining);
  }

  function stopPlaying() {
    playing = false;
    setPlaying(null);
    remaining = minGap + Math.floor(Math.random() * (maxGap - minGap + 1));
  }

  return {
    update(visible: boolean, reducedMotion: boolean) {
      const nextAllowed = visible && !reducedMotion;
      if (allowed === nextAllowed) return;
      allowed = nextAllowed;
      if (allowed) {
        schedule();
      } else if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        remaining = Math.max(0, due - Date.now());
      } else if (playing) {
        stopPlaying();
      }
    },
    finish() {
      if (!playing) return;
      stopPlaying();
      schedule();
    },
    dispose() {
      clearTimeout(timer);
      timer = undefined;
      allowed = false;
      if (playing) {
        playing = false;
        setPlaying(null);
      }
    },
  };
}
