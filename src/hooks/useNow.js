import { useEffect, useState } from 'react';
import { CLOCK_TICK_MS } from '../constants.js';

/**
 * Current time in ms, refreshed on an interval so relative times and staleness stay accurate.
 * While `enabled` is false nothing ticks, so idle screens do not re-render every minute.
 */
export function useNow(intervalMs = CLOCK_TICK_MS, enabled = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled]);
  return now;
}
