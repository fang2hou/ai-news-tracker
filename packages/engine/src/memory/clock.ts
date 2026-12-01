import type { Clock } from "@tracker/kernel";

export interface ManualClock extends Clock {
  set(now: number): void;
  advance(ms: number): number;
}

// Time moves only when a test or a local runner moves it.
export function manualClock(start: number): ManualClock {
  let current = start;
  return {
    now: () => current,
    set: (now) => {
      current = now;
    },
    advance: (ms) => {
      current += ms;
      return current;
    },
  };
}
