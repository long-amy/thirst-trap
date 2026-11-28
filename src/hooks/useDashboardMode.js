import { useState, useEffect, useSyncExternalStore, useCallback } from 'react';

// The wall-tablet dashboard shows on wide landscape screens.
export const DASHBOARD_QUERY = '(min-width: 900px) and (orientation: landscape)';
const MODE_KEY = 'tt:mode'; // 'dashboard' | 'app'; absent means automatic

function readMode() {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === 'dashboard' || v === 'app' ? v : null;
  } catch { return null; }
}

function writeMode(mode) {
  try {
    if (mode === 'dashboard' || mode === 'app') localStorage.setItem(MODE_KEY, mode);
    else localStorage.removeItem(MODE_KEY);
  } catch { /* storage unavailable */ }
}

/** Applies ?mode=dashboard|app|auto once, then drops it from the URL so a reload doesn't re-apply it. */
function consumeModeParam() {
  try {
    const url = new URL(window.location.href);
    const param = url.searchParams.get('mode');
    if (param === null) return;
    if (param === 'dashboard' || param === 'app') writeMode(param);
    else if (param === 'auto') writeMode(null);
    url.searchParams.delete('mode');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  } catch { /* ignore a malformed URL */ }
}

function subscribeMedia(callback) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia(DASHBOARD_QUERY);
  mq.addEventListener('change', callback);
  return () => mq.removeEventListener('change', callback);
}
const mediaMatches = () => typeof window.matchMedia === 'function' && window.matchMedia(DASHBOARD_QUERY).matches;

/**
 * Whether to show the dashboard instead of the tabbed app.
 *
 * Automatic by default (wide landscape screens). `?mode=dashboard` / `?mode=app`
 * force it and are remembered in localStorage `tt:mode`; `?mode=auto` clears that.
 * While the dashboard is showing (`active`), <body> gets class `tt-dashboard`.
 *
 * @returns { dashboard, canDashboard, setMode }  canDashboard: the screen is
 *   wide landscape, so the app can offer a switch back to the dashboard.
 *   setMode: 'dashboard' | 'app' | 'auto'.
 */
export function useDashboardMode(active = true) {
  const [stored, setStored] = useState(() => { consumeModeParam(); return readMode(); });
  const canDashboard = useSyncExternalStore(subscribeMedia, mediaMatches, () => false);
  const dashboard = stored ? stored === 'dashboard' : canDashboard;

  const setMode = useCallback(mode => {
    writeMode(mode);
    setStored(mode === 'dashboard' || mode === 'app' ? mode : null);
  }, []);

  const showing = dashboard && active;
  useEffect(() => {
    document.body.classList.toggle('tt-dashboard', showing);
    return () => document.body.classList.remove('tt-dashboard');
  }, [showing]);

  return { dashboard, canDashboard, setMode };
}
