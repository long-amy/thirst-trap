import { useEffect } from 'react';

/**
 * Keeps the screen on while `enabled` and the page is visible. The browser drops
 * the lock whenever the page is hidden, so it's requested again on return.
 * Silently does nothing where the Screen Wake Lock API is missing or refused.
 */
export function useWakeLock(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || !navigator.wakeLock) return undefined;
    let sentinel = null;
    let cancelled = false;

    async function request() {
      if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (cancelled) { lock.release().catch(() => {}); return; }
        sentinel = lock;
      } catch { /* denied (low battery, not allowed): carry on without it */ }
    }

    const onVisible = () => { if (document.visibilityState === 'visible') request(); };
    request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      sentinel?.release().catch(() => {});
    };
  }, [enabled]);
}
