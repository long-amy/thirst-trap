import { useState, useEffect } from 'react';
import { todayISO } from '../lib/dates';

/**
 * Today's local date as 'YYYY-MM-DD', re-read at local midnight and whenever the
 * page becomes visible again (timers stall while a tablet sleeps). Components
 * re-render when it changes, so "today" views roll over by themselves.
 */
export function useMidnightTick() {
  const [today, setToday] = useState(() => todayISO());

  useEffect(() => {
    let timer = null;

    function schedule() {
      clearTimeout(timer);
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
      timer = setTimeout(() => { setToday(todayISO()); schedule(); }, next - now);
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setToday(todayISO());
      schedule();
    };

    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return today;
}
