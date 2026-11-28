import { useState, useEffect, useCallback } from 'react';

export const NIGHT_START_HOUR = 22;
export const NIGHT_END_HOUR = 7;
export const LIFT_MS = 5 * 60 * 1000;

/** 22:00 to 06:59 local. */
export function isNight(date) {
  const h = date.getHours();
  return h >= NIGHT_START_HOUR || h < NIGHT_END_HOUR;
}

/**
 * Night dimming for an always-on screen. `dimmed` is true overnight; `lift()`
 * switches it off for five minutes (call it when the dim overlay is tapped).
 * `now` is the clock in ms, refreshed every 15 s, for "just now" style labels.
 */
export function useNightDim() {
  const [now, setNow] = useState(() => Date.now());
  const [liftedUntil, setLiftedUntil] = useState(0);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);

  const lift = useCallback(() => {
    const t = Date.now();
    setNow(t);
    setLiftedUntil(t + LIFT_MS);
  }, []);

  return { dimmed: isNight(new Date(now)) && now >= liftedUntil, lift, now };
}
